// ============================================================
// 上下文压缩 — head/middle/tail AI 摘要 + 阈值自动触发
// ============================================================
// 解决的问题:
//   长对话会让上下文窗口爆满,API 调用越来越贵越来越慢。
//   把历史消息压缩成结构化摘要,释放窗口又保留关键信息。
//
// 策略(head/middle/tail,借鉴 opencode compaction.ts 思路):
//   - head:  保留首条用户消息(原始意图,不可丢)
//   - tail:  保留最近 N 条消息(当前工作上下文,逐字保留)
//   - middle: 中段全部交给 AI 生成结构化摘要,替换为单条 summary 消息
//
// 与旧 /compact 命令的关系:
//   旧逻辑(keep system + last 10, AI 摘要其余)被抽到本模块的
//   compactMessages()。/compact 命令改为调用本函数,行为不变;
//   同时新增 maybeAutoCompact() 供 chat.ts 在每轮结束后按阈值自动触发。
//
// 降级策略:
//   AI 摘要失败(网络/限流)→ 降级用 relay.ts 的 compressMessages
//   做本地字符级压缩,保证压缩流程不中断。
// ============================================================

import type { Message } from '../types.js'
import { createClient } from '../api-client.js'
import { API_CONFIG, MULTI_MODEL_CONFIG, CONTEXT_CONFIG } from '../config.js'
import { compressMessages } from '../agent/relay.js'
import { shouldCompact } from '../context/counter.js'

/** 压缩进度回调(0-100) */
export type ProgressFn = (percent: number, text: string) => void

export interface CompactOptions {
  /** 保留尾部的消息条数(默认 10) */
  keepRecent?: number
  /** 是否保留首条用户消息作为 head(默认 true) */
  keepHead?: boolean
  /** 进度回调(可选) */
  onProgress?: ProgressFn
  /** 自定义模型(默认用 MULTI_MODEL_CONFIG.default) */
  model?: string
  /** AbortSignal */
  signal?: AbortSignal
}

/** 压缩结果 */
export interface CompactResult {
  /** 压缩后的新消息列表 */
  messages: Message[]
  /** 生成的摘要文本 */
  summary: string
  /** 是否用了 AI 摘要(false=降级为本地压缩) */
  usedAI: boolean
  /** 原消息条数 */
  originalCount: number
  /** 新消息条数 */
  newCount: number
}

/** 9 段式摘要的 system prompt(沿用旧 /compact 的成熟 prompt) */
const SUMMARY_SYSTEM_PROMPT = `你是对话压缩器。把给定对话压缩成结构化摘要，严格输出以下 9 段（每段一行，简短）：

1. 主要请求和意图
2. 关键技术概念
3. 文件和代码段（改动过的文件路径）
4. 错误和修复
5. 问题解决
6. 待完成任务
7. 当前工作
8. 关键用户偏好
9. 下一步建议

只输出摘要，不要解释。每段不超过 100 字。`

/** 把要压缩的消息转成纯文本喂给 AI */
function messagesToConvText(msgs: Message[]): string {
  return msgs
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => {
      const role = m.role === 'user' ? '用户' : 'AI'
      const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content).slice(0, 500)
      return `[${role}]: ${content}`
    })
    .join('\n\n')
    .slice(0, 30000) // 截断防超长
}

/** 用 AI 生成结构化摘要;失败则返回 null(由调用方降级) */
async function generateAISummary(
  msgs: Message[],
  model: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const api = await createClient()
  const convText = messagesToConvText(msgs)
  if (!convText.trim()) return null

  try {
    const result = await api.chat({
      model,
      system: SUMMARY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: convText }],
      max_tokens: 1500,
      signal,
    })
    return result.text
  } catch {
    return null
  }
}

/** 降级: 用 relay.ts 的 compressMessages 做本地字符级压缩,拼成摘要文本 */
function fallbackSummary(msgs: Message[]): string {
  const compressed = compressMessages(msgs, 8000)
  return compressed
    .filter((m) => m.role !== 'system')
    .map((m) => m.content)
    .join('\n')
}

/**
 * 核心: 把 messages 压缩成 head + summary + tail。
 *
 * 流程:
 *   1. 分离 system / head(首条 user) / middle / tail(最近 N 条)
 *   2. middle 交给 AI 生成 9 段摘要;失败降级本地压缩
 *   3. 重组为 [system..., head?, summaryMsg, ...tail]
 *
 * 不修改原数组,返回新数组。
 */
export async function compactMessages(
  messages: Message[],
  opts: CompactOptions = {},
): Promise<CompactResult> {
  const keepRecent = opts.keepRecent ?? 10
  const keepHead = opts.keepHead ?? true
  const model = opts.model || API_CONFIG.model || MULTI_MODEL_CONFIG.default
  const onProgress = opts.onProgress
  const originalCount = messages.length

  if (originalCount < 10) {
    onProgress?.(100, '消息太少,无需压缩')
    return {
      messages: [...messages],
      summary: '',
      usedAI: false,
      originalCount,
      newCount: originalCount,
    }
  }

  onProgress?.(10, `分析完成,共 ${originalCount} 条消息`)

  const systemMsgs = messages.filter((m) => m.role === 'system')
  const convMsgs = messages.filter((m) => m.role === 'user' || m.role === 'assistant')

  if (convMsgs.length <= keepRecent) {
    onProgress?.(100, '对话较短,无需压缩')
    return {
      messages: [...messages],
      summary: '',
      usedAI: false,
      originalCount,
      newCount: originalCount,
    }
  }

  // 切分: head(可选,首条 user) + middle(待压缩) + tail(保留)
  let head: Message[] = []
  let restForTail = convMsgs
  if (keepHead && convMsgs.length > 0) {
    // head 取首条 user;但若首条已在 tail 范围内则不重复取
    const firstUserIdx = convMsgs.findIndex((m) => m.role === 'user')
    if (firstUserIdx >= 0 && firstUserIdx < convMsgs.length - keepRecent) {
      head = [convMsgs[firstUserIdx]!]
      restForTail = convMsgs.slice(firstUserIdx + 1)
    }
  }
  const tail = restForTail.slice(-keepRecent)
  const middle = restForTail.slice(0, restForTail.length - keepRecent)

  if (middle.length === 0) {
    onProgress?.(100, '无中段可压缩')
    const newMessages = [...systemMsgs, ...head, ...tail]
    return {
      messages: newMessages,
      summary: '',
      usedAI: false,
      originalCount,
      newCount: newMessages.length,
    }
  }

  onProgress?.(30, `正在生成摘要(${middle.length} 条消息)…`)

  // 优先 AI 摘要;失败降级
  let summary: string | null = null
  let usedAI = false
  try {
    summary = await generateAISummary(middle, model, opts.signal)
    if (summary) usedAI = true
  } catch {
    summary = null
  }
  if (!summary) {
    onProgress?.(50, 'AI 摘要失败,降级本地压缩…')
    summary = fallbackSummary(middle)
    usedAI = false
  }

  onProgress?.(80, '摘要生成完成')

  const summaryMsg: Message = {
    id: `compact-${Date.now()}`,
    role: 'user',
    content: `[以下为之前对话的压缩摘要]\n${summary}`,
    timestamp: Date.now(),
  }

  const newMessages: Message[] = [...systemMsgs, ...head, summaryMsg, ...tail]
  onProgress?.(100, '压缩完成')

  return {
    messages: newMessages,
    summary,
    usedAI,
    originalCount,
    newCount: newMessages.length,
  }
}

/**
 * 自动压缩入口: 检查上下文使用率,超阈值则压缩并就地替换 ctx.messages。
 *
 * 供 chat.ts 在每轮 agent.run 结束后调用:
 *   const acted = await maybeAutoCompact(sessionId, ctx, result.contextUsage)
 *
 * @returns 是否真的执行了压缩(true=已压缩)
 */
export async function maybeAutoCompact(
  sessionId: string,
  ctx: { messages: Message[] },
  usage: number,
  opts: { signal?: AbortSignal; onProgress?: ProgressFn } = {},
): Promise<boolean> {
  if (!shouldCompact(usage)) return false
  const threshold = CONTEXT_CONFIG.compactThreshold ?? 80
  opts.onProgress?.(0, `上下文 ${Math.round(usage)}% 超阈值 ${threshold}%,触发自动压缩`)
  const result = await compactMessages(ctx.messages, {
    keepRecent: 10,
    keepHead: true,
    signal: opts.signal,
    onProgress: opts.onProgress,
  })
  ctx.messages = result.messages
  // 压缩后 epoch 必然变化,推进版本号让正在跑的子任务感知到过期
  // (避免子 agent 把旧快照写回覆盖压缩结果)
  // bumpEpoch 在此 import 会循环依赖? 不会: context-epoch 不依赖本文件。
  const { bumpEpoch } = await import('./context-epoch.js')
  bumpEpoch(sessionId)
  return true
}
