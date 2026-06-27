// ════════════════════════════════════════════════════════════
// prefix-cache.ts — ImmutablePrefix 优化器（学自 Reasonix client.ts）
// ════════════════════════════════════════════════════════════
// DeepSeek 的 prefix cache 工作原理：
//   - 把 prompt 的前缀做 hash，下次相同前缀直接命中缓存
//   - 命中部分价格只有未命中的 1/5
//   - 一旦前缀有任何字节变化，整个缓存失效
//
// 所以省token的核心策略：
//   1. system prompt 的"稳定部分"放最前面（身份、规则、工具定义）
//   2. "动态部分"放后面（当前任务、记忆、计划）
//   3. few-shot 示例放在稳定部分末尾（让 cache 覆盖到）
//   4. 每轮只在尾部追加，绝不修改头部
//
// 这个模块负责把 system prompt 拆成 [stable, dynamic] 两段
// ════════════════════════════════════════════════════════════

export interface StablePrefix {
  /** 稳定部分（身份+规则+环境+工具说明），跨轮不变 */
  stable: string
  /** 稳定部分的指纹（用于检测是否真的没变）*/
  fingerprint: string
}

export interface DynamicSuffix {
  /** 动态部分（任务、记忆、计划），每轮可能变 */
  dynamic: string
}

/**
 * 计算稳定部分的指纹（简单 hash，用于检测变化）
 * 如果指纹变了，说明 cache 会失效
 */
export function hashString(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0
  }
  return (h >>> 0).toString(16)
}

/**
 * 构建稳定前缀
 * @param identity 身份声明（"你是 ForgeMeteor..."）
 * @param rules 核心规则
 * @param env 环境信息（cwd/platform/shell）
 * @param toolSpecs 工具说明（name + description，不含 schema）
 */
export function buildStablePrefix(
  identity: string,
  rules: string[],
  env: string,
  toolSpecs: { name: string; description: string }[],
): StablePrefix {
  const parts: string[] = []
  parts.push(identity)
  if (rules.length > 0) {
    parts.push(rules.map((r, i) => `${i + 1}. ${r}`).join('\n'))
  }
  parts.push(env)
  if (toolSpecs.length > 0) {
    parts.push('# 可用工具\n' + toolSpecs.map(t => `- ${t.name}: ${t.description}`).join('\n'))
  }
  const stable = parts.join('\n\n')
  return { stable, fingerprint: hashString(stable) }
}

/**
 * 组装完整 system prompt
 * 顺序：[stable][dynamic]
 * 保证 stable 在前，dynamic 在后，最大化 cache 命中
 */
export function assembleSystemPrompt(prefix: StablePrefix, suffix: DynamicSuffix): string {
  if (!suffix.dynamic) return prefix.stable
  return `${prefix.stable}\n\n${suffix.dynamic}`
}

/**
 * 检测两轮之间稳定前缀是否变化
 * 返回 true 表示 cache 会失效（需要警告）
 */
export function isPrefixChanged(a: StablePrefix, b: StablePrefix): boolean {
  return a.fingerprint !== b.fingerprint
}

/**
 * 给出优化建议：当检测到 cache 命中率低时，提示哪些内容应该移到稳定区
 */
export function suggestStabilization(currentDynamic: string): string[] {
  const suggestions: string[] = []
  // 如果动态部分包含"你是"/"规则"等本应稳定的内容
  if (/^你是|^You are|^# 规则|^# Rules/m.test(currentDynamic)) {
    suggestions.push('检测到身份/规则在动态部分，建议移到稳定前缀以提高 cache 命中率')
  }
  // 如果动态部分包含工具说明
  if (/可用工具|Available tools/i.test(currentDynamic)) {
    suggestions.push('工具说明在动态部分，建议移到稳定前缀')
  }
  return suggestions
}

// ════════════════════════════════════════════════════════════
// 微压缩（学自 ccm2 microCompact.ts）
// ════════════════════════════════════════════════════════════
// 长 conversation 里堆积大量历史工具结果（file_read 输出、grep 命中、bash 日志），
// 这些占了 token 大头。microCompact 不调 LLM 摘要，只做"原地裁剪"：
//   - 保留最新 N 条工具结果原样（活跃上下文）
//   - 旧的只读工具结果替换成占位符 "[Old tool result cleared (prefix-cache safe)]"
//   - 只动尾部（append-only），不动头部 → 不破坏 prefix cache
//
// 这种 tail-only mutation 是 prefix-cache safe 的：
//   错误做法：删中间某条 → 后面所有 token 偏移 → 整段 cache 失效
//   正确做法：从尾部往后缩，保留前缀 → cache 命中不受影响
// ════════════════════════════════════════════════════════════

/** 可被微压缩的工具（只读类，结果过期不影响推理） */
export const MICROCOMPACTABLE_TOOLS = new Set([
  'file_read', 'glob', 'grep', 'list_dir', 'search_codebase',
  'web_search', 'web', 'code_analyze',
])

/** 占位符：替换旧 tool result 内容，prefix-cache safe */
export const MC_CLEARED_PLACEHOLDER = '[Old tool result cleared — prefix-cache safe]'

export interface MicroCompactOptions {
  /** 保留最近 N 条工具结果原样，更早的替换为占位符 */
  keepRecentN: number
  /** 单条结果超过此字符数才考虑压缩（短的不动） */
  minCharsToCompact: number
  /** 估算的 token 上限（超过触发压缩） */
  tokenBudget: number
}

export const DEFAULT_MICRO_COMPACT: MicroCompactOptions = {
  keepRecentN: 6,
  minCharsToCompact: 500,
  tokenBudget: 60_000,
}

/** 粗略估算 token 数（4 字符 ≈ 1 token，中英文混合近似） */
export function roughTokenCount(s: string): number {
  return Math.ceil(s.length / 3.5)
}

/**
 * 对话历史微压缩：把旧的工具结果替换为占位符
 * @param messages 对话消息（role + content）
 * @param options  压缩选项
 * @returns [压缩后消息, 被压缩的条数]
 *
 * 策略：
 *   1. 算总 token，不超预算 → 原样返回
 *   2. 超预算 → 从最旧开始替换 tool result 为占位符
 *   3. 保留 keepRecentN 条最新结果不动
 *   4. 只动 user 消息中"工具结果"部分（不动 assistant 消息）
 *
 * 注意：这里只裁 user 消息里的 tool result（main.ts 里 result 直接 push 成 user role）
 */
export function microCompactMessages(
  messages: { role: string; content: string }[],
  options: MicroCompactOptions = DEFAULT_MICRO_COMPACT,
): { messages: { role: string; content: string }[]; compactedCount: number } {
  const totalTokens = messages.reduce((sum, m) => sum + roughTokenCount(m.content), 0)
  if (totalTokens <= options.tokenBudget) {
    return { messages, compactedCount: 0 }
  }

  // 找出所有 user role 的 tool result（按 main.ts 约定，工具结果 push 成 user 消息）
  // 倒序数：保留最后 keepRecentN 条
  const result = messages.map(m => ({ ...m }))
  let userToolIdxs: number[] = []
  result.forEach((m, i) => {
    if (m.role === 'user' && m.content.length > options.minCharsToCompact) {
      userToolIdxs.push(i)
    }
  })

  // 保留最后 N 条不动，更旧的替换
  const toCompact = userToolIdxs.slice(0, Math.max(0, userToolIdxs.length - options.keepRecentN))
  let compactedCount = 0
  for (const idx of toCompact) {
    // 已经是占位符 → 跳过
    if (result[idx].content === MC_CLEARED_PLACEHOLDER) continue
    result[idx].content = MC_CLEARED_PLACEHOLDER
    compactedCount++
    // 提前退出：压缩后已经够小
    const nowTokens = result.reduce((s, m) => s + roughTokenCount(m.content), 0)
    if (nowTokens <= options.tokenBudget) break
  }

  return { messages: result, compactedCount }
}

// ════════════════════════════════════════════════════════════
// 跨调用 cache break 检测（学自 ccm2 promptCacheBreakDetection.ts）
// ════════════════════════════════════════════════════════════
// 当 cache 命中率突降（cacheReadTokens 大幅下跌），自动定位原因：
//   - system prompt 变了？
//   - tool schemas 变了？
//   - 模型/betas 变了？
// 输出诊断信息辅助调优。
// ════════════════════════════════════════════════════════════

export interface PromptStateSnapshot {
  systemHash: string
  toolsHash: string
  model: string
  systemCharCount: number
  toolNames: string[]
}

interface PrevState extends PromptStateSnapshot {
  callCount: number
  prevCacheReadTokens: number | null
}

const prevStateByAgent = new Map<string, PrevState>()
const MIN_CACHE_MISS_TOKENS = 2000

/** Phase 1（调用前）：记录当前 prompt 状态，检测变化
 *  返回变化说明（无变化返回 null） */
export function recordPromptState(
  agentKey: string,
  snapshot: PromptStateSnapshot,
): string | null {
  const prev = prevStateByAgent.get(agentKey)
  if (!prev) {
    prevStateByAgent.set(agentKey, { ...snapshot, callCount: 1, prevCacheReadTokens: null })
    return null
  }
  prev.callCount++

  const reasons: string[] = []
  if (prev.systemHash !== snapshot.systemHash) {
    const delta = snapshot.systemCharCount - prev.systemCharCount
    reasons.push(`system prompt 变了 (${delta >= 0 ? '+' : ''}${delta} chars)`)
  }
  if (prev.toolsHash !== snapshot.toolsHash) {
    const added = snapshot.toolNames.filter(t => !prev.toolNames.includes(t))
    const removed = prev.toolNames.filter(t => !snapshot.toolNames.includes(t))
    if (added.length || removed.length) {
      reasons.push(`工具集变了 (+${added.length}/-${removed.length}: +${added.join(',')}/-${removed.join(',')})`)
    } else {
      reasons.push('工具 schema 变了（工具集没变）')
    }
  }
  if (prev.model !== snapshot.model) {
    reasons.push(`模型变了 (${prev.model} → ${snapshot.model})`)
  }

  // 更新状态
  Object.assign(prev, snapshot)
  return reasons.length ? reasons.join('; ') : null
}

/** Phase 2（调用后）：根据 cacheReadTokens 检测是否真的 break
 *  返回 break 说明（无 break 返回 null） */
export function checkCacheBreak(
  agentKey: string,
  cacheReadTokens: number,
  pendingReason: string | null,
): string | null {
  const state = prevStateByAgent.get(agentKey)
  if (!state) return null
  const prev = state.prevCacheReadTokens
  state.prevCacheReadTokens = cacheReadTokens
  if (prev === null) return null

  const drop = prev - cacheReadTokens
  if (drop < MIN_CACHE_MISS_TOKENS) return null
  if (cacheReadTokens >= prev * 0.95) return null

  // 真的 break 了
  if (pendingReason) {
    return `[cache-break] cache read ${prev}→${cacheReadTokens} (-${drop})，原因: ${pendingReason}`
  }
  // 客户端没变化但 cache 跌了 → 多半是 TTL 过期（5min/1h）
  return `[cache-break] cache read ${prev}→${cacheReadTokens} (-${drop})，客户端无变化，疑似 TTL 过期`
}
