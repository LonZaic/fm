// ════════════════════════════════════════════════════════════
// cache.ts — DeepSeek prefix cache 追踪 + 真实成本计算
// ════════════════════════════════════════════════════════════
// 学自 DeepSeek-Reasonix 的 telemetry/stats.ts
//
// 核心：DeepSeek 的 prefix cache 命中部分价格只有未命中的 1/5
//   - 命中: $0.028 / 1M tokens (deepseek-chat/v4-flash)
//   - 未命中: $0.139 / 1M tokens
//   - 输出: $0.278 / 1M tokens
//
// 省token的关键：保持 system prompt + tool specs + few-shots 稳定
// 让 DeepSeek 的 prefix cache 尽量命中
// ════════════════════════════════════════════════════════════

/** 单次 API 调用的 usage 快照 */
export interface UsageSnapshot {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  promptCacheHitTokens?: number
  promptCacheMissTokens?: number
}

/** DeepSeek 定价（USD per 1M tokens）*/
const DEEPSEEK_PRICING: Record<string, { hit: number; miss: number; output: number }> = {
  'deepseek-chat': { hit: 0.028, miss: 0.139, output: 0.278 },
  'deepseek-reasoner': { hit: 0.028, miss: 0.139, output: 0.278 },
  'deepseek-v4-flash': { hit: 0.028, miss: 0.139, output: 0.278 },
  'deepseek-v4-pro': { hit: 0.139, miss: 1.667, output: 3.333 },
}

/** 上下文窗口（prompt 侧）*/
const CONTEXT_WINDOW: Record<string, number> = {
  'deepseek-chat': 1_000_000,
  'deepseek-reasoner': 1_000_000,
  'deepseek-v4-flash': 1_000_000,
  'deepseek-v4-pro': 1_000_000,
}
const DEFAULT_WINDOW = 131_072

/** 计算单次调用的真实 USD 成本（考虑 cache 命中）*/
export function costUsd(model: string, u: UsageSnapshot): number {
  const p = DEEPSEEK_PRICING[model]
  if (!p) return 0
  const hit = u.promptCacheHitTokens ?? 0
  const miss = u.promptCacheMissTokens ?? u.inputTokens ?? 0
  return (hit * p.hit + miss * p.miss + u.outputTokens * p.output) / 1_000_000
}

/** cache 命中率（0~1）*/
export function cacheHitRatio(u: UsageSnapshot): number {
  const hit = u.promptCacheHitTokens ?? 0
  const miss = u.promptCacheMissTokens ?? 0
  const denom = hit + miss
  return denom > 0 ? hit / denom : 0
}

/** 因 cache 命中省下的 USD（相比全 miss）*/
export function cacheSavingsUsd(model: string, u: UsageSnapshot): number {
  const p = DEEPSEEK_PRICING[model]
  if (!p) return 0
  const hit = u.promptCacheHitTokens ?? 0
  return (hit * (p.miss - p.hit)) / 1_000_000
}

/** 获取模型的上下文窗口大小 */
export function contextWindow(model: string): number {
  return CONTEXT_WINDOW[model] ?? DEFAULT_WINDOW
}

// ─── 会话级累计器 ──────────────────────────────────────────

export class SessionUsage {
  private turns: UsageSnapshot[] = []
  private model: string

  constructor(model: string = 'deepseek-chat') {
    this.model = model
  }

  setModel(m: string) { this.model = m }

  record(u: UsageSnapshot): void {
    this.turns.push(u)
  }

  get lastTurn(): UsageSnapshot | null {
    return this.turns.length > 0 ? this.turns[this.turns.length - 1]! : null
  }

  get totalInput(): number {
    return this.turns.reduce((s, t) => s + t.inputTokens, 0)
  }
  get totalOutput(): number {
    return this.turns.reduce((s, t) => s + t.outputTokens, 0)
  }
  get totalCost(): number {
    return this.turns.reduce((s, t) => s + costUsd(this.model, t), 0)
  }
  get totalSavings(): number {
    return this.turns.reduce((s, t) => s + cacheSavingsUsd(this.model, t), 0)
  }
  /** 会话级平均 cache 命中率 */
  get aggregateCacheHitRatio(): number {
    let hit = 0, miss = 0
    for (const t of this.turns) {
      hit += t.promptCacheHitTokens ?? 0
      miss += t.promptCacheMissTokens ?? 0
    }
    const d = hit + miss
    return d > 0 ? hit / d : 0
  }
  get turnCount(): number { return this.turns.length }

  reset(): void { this.turns = [] }
}
