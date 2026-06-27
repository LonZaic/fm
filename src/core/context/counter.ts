// ============================================================
// 上下文 Token 计算 — 抄自 CC 的 tokenCountWithEstimation
// ============================================================
// 这个模块负责精确估算当前上下文窗口的使用量。
//
// CC (Claude Code) 的算法:
//   1. 从消息列表末尾向前扫描，找到最后一条带 API usage 的 assistant 消息
//   2. 用该 usage 的 input_tokens + output_tokens 作为"基线"
//   3. 加上该消息之后新增消息的粗估 token 数
//   4. 找不到 API usage → 全量粗估
//
// 为什么这样做？
//   API 返回的 input_tokens 已经包含了 system prompt + tools + 所有消息，
//   是精确值。用这个做基线比全程粗估准确得多。
//
// 注意: DeepSeek API 返回的 prompt_tokens 已包含 system prompt + tools defs，
//   所以基线本身已覆盖固定开销。新增消息的粗估只用于补充。
// ============================================================
import type { Message } from '../types.js'
import { CONTEXT_CONFIG } from '../config.js'

// ─── 粗估常量 ──────────────────────────────────────────────

/**
 * 中英文混合时约 2.5 字符 = 1 token
 * DeepSeek tokenizer 对中文约 1.5-2.5 字符/token
 * 对英文约 3-4 字符/token
 * 混在一起用 2.5 作为中间值
 */
const BYTES_PER_TOKEN = 2.5

/** 粗估一段文本的 token 数 */
export function roughTokenCount(content: string): number {
  if (!content) return 0
  return Math.ceil(content.length / BYTES_PER_TOKEN)
}

/** 粗估一条完整消息的 token 数（content + reasoning + toolCalls + toolResults） */
export function countMessageTokens(msg: Message): number {
  let tokens = roughTokenCount(msg.content || '')

  // 推理内容也计入
  if (msg.reasoning) {
    tokens += roughTokenCount(msg.reasoning)
  }

  // 工具调用的参数
  if (msg.toolCalls) {
    for (const tc of msg.toolCalls) {
      tokens += roughTokenCount(tc.name + JSON.stringify(tc.args))
    }
  }

  // 工具执行结果
  if (msg.toolResults) {
    for (const tr of msg.toolResults) {
      tokens += roughTokenCount(tr.output || '')
    }
  }

  return tokens
}

/** 粗估整个消息列表的总 token 数 */
export function countTotalTokens(messages: Message[]): number {
  return messages.reduce((sum, m) => sum + countMessageTokens(m), 0)
}

// ─── 精确估算（CC算法）────────────────────────────────────

/**
 * 从消息列表中提取最后一条 API 调用返回的 usage。
 *
 * 从末尾向前遍历 assistant 消息，
 * 找到第一个带 usage 的 → 返回其 input+output tokens 总和 和 该消息的索引。
 *
 * 这个 usage 是 API 返回的精确值，比字符估算准确得多。
 */
function findLastApiUsage(messages: Message[]): { tokens: number; index: number } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]

    // usage 通过 attachUsageToMessage() 挂到消息上
    const usage = (msg as any).usage as
      { inputTokens: number; outputTokens: number; totalTokens: number } | undefined

    if (usage && usage.inputTokens > 0) {
      return {
        // API 返回的 input_tokens 已经包含 system prompt + tools + 所有消息
        // 加上 output_tokens 得到该次 API 调用的完整上下文大小
        tokens: usage.inputTokens + usage.outputTokens,
        index: i,
      }
    }
  }
  return null
}

/**
 * 🔥 核心函数 — 精确估算上下文 token 数
 *
 * 算法: contextSize = lastApiUsage(input+output) + roughEstimate(messages after lastApiUsage)
 *
 * 找不到 API usage → 全量粗估
 */
export function getEstimatedTokens(messages: Message[]): number {
  if (!messages || messages.length === 0) return 0

  const lastUsage = findLastApiUsage(messages)
  if (lastUsage) {
    // 基线 = API 返回的精确值
    // 增量 = 基线之后新增消息的粗估
    const newMessages = messages.slice(lastUsage.index + 1)
    const newTokens = countTotalTokens(newMessages)
    return lastUsage.tokens + newTokens
  }

  // 没有 API usage → 全量粗估
  return countTotalTokens(messages)
}

/**
 * 上下文使用百分比 (0-100)
 *
 * 百分比 = tokens / windowTokens × 100
 * 有消息但估算为0 → 返回 1%（避免前端显示 0% 产生误判）
 */
export function getContextUsage(messages: Message[], additionalTokens = 0): number {
  if (!messages || messages.length === 0) return 0
  const tokens = getEstimatedTokens(messages) + additionalTokens
  if (tokens <= 0) return 0
  const pct = Math.round((tokens / CONTEXT_CONFIG.windowTokens) * 100)
  return Math.max(pct, 1)  // 至少1%
}

/**
 * 将 API 返回的 usage 挂到消息上
 *
 * 调用时机: 每次 api.chat() 返回后
 * 这样 findLastApiUsage() 就能自动找到最新最准确的基线
 *
 * 用法: attachUsageToMessage(aiMsg, { inputTokens: 5000, outputTokens: 200, totalTokens: 5200 })
 */
export function attachUsageToMessage(
  msg: Message,
  usage: { inputTokens: number; outputTokens: number; totalTokens: number },
): void {
  ;(msg as any).usage = usage
}

// ─── 阈值判断 ──────────────────────────────────────────────

/** 是否到达手动压缩阈值（compactThreshold，默认 80%） */
export function shouldCompact(usage: number): boolean {
  return usage >= (CONTEXT_CONFIG.compactThreshold || 80)
}

/** 是否到达统一行动阈值（contextActionThreshold，默认 70%）— compact/relay 互斥触发点 */
export function shouldRelay(usage: number): boolean {
  return usage >= CONTEXT_CONFIG.contextActionThreshold
}

// ─── 向后兼容（已废弃，保留防止报错）────────────────────
/** @deprecated 改用 attachUsageToMessage */
export function recordApiPromptTokens(tokens: number, messageCount: number): void {
  // no-op
}
/** @deprecated 不再需要 */
export function resetContextTracker(): void {
  // no-op
}
