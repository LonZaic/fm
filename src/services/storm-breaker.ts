// ════════════════════════════════════════════════════════════
// storm-breaker.ts — 重复工具调用风暴检测（学自 Reasonix repair/storm.ts）
// ════════════════════════════════════════════════════════════
// 问题：AI 有时会陷入循环，反复调用同一个工具+同样的参数
//   例如连续 3 次 read_file("同一个文件") 却不推进任务
//
// 解决：维护一个滑动窗口（默认 6 条），检测 (name, args) 重复
//   - 突变型调用（写文件）清空窗口
//   - 只读型调用累计，超过阈值（默认 3）→ 抑制并提示 AI 换方法
// ════════════════════════════════════════════════════════════

import type { ToolCall } from '../core/types.ts'

/** 判断工具是否为突变型（写操作）*/
export type IsMutating = (call: ToolCall) => boolean
/** 判断工具是否豁免风暴检测（状态查询类）*/
export type IsStormExempt = (call: ToolCall) => boolean

interface RecentEntry {
  name: string
  args: string
  readOnly: boolean
}

/** 默认的突变型工具判断 */
export function defaultIsMutating(call: ToolCall): boolean {
  const n = call.name.toLowerCase()
  return /write|edit|delete|create|move|rename|bash|spawn/.test(n)
}

/** 默认的豁免工具（状态查询，永远不算重复）*/
export function defaultIsStormExempt(call: ToolCall): boolean {
  const n = call.name.toLowerCase()
  return /status|memory|plan|todo|usage|help/.test(n)
}

export class StormBreaker {
  private readonly windowSize: number
  private readonly threshold: number
  private readonly isMutating: IsMutating
  private readonly isStormExempt: IsStormExempt
  private recent: RecentEntry[] = []

  constructor(
    windowSize = 6,
    threshold = 3,
    isMutating: IsMutating = defaultIsMutating,
    isStormExempt: IsStormExempt = defaultIsStormExempt,
  ) {
    this.windowSize = windowSize
    this.threshold = threshold
    this.isMutating = isMutating
    this.isStormExempt = isStormExempt
  }

  /** 检查一次工具调用是否应该被抑制 */
  inspect(call: ToolCall): { suppress: boolean; reason?: string } {
    const name = call.name
    if (!name) return { suppress: false }
    if (this.isStormExempt(call)) return { suppress: false }

    const args = JSON.stringify(call.args ?? {})
    const mutating = this.isMutating(call)
    const readOnly = !mutating

    // 突变型调用清空只读历史（写之后的读不算重复）
    if (mutating) {
      this.recent = this.recent.filter(e => !e.readOnly)
    }

    // 统计窗口内相同 (name, args) 的次数
    let repeats = 0
    for (const e of this.recent) {
      if (e.name === name && e.args === args) repeats++
    }

    // 入窗
    this.recent.push({ name, args, readOnly })
    if (this.recent.length > this.windowSize) {
      this.recent.shift()
    }

    if (repeats + 1 >= this.threshold) {
      return {
        suppress: true,
        reason: `检测到重复调用 ${name}（相同参数 ${repeats + 1} 次），请换一种方法或检查上一次的结果`,
      }
    }
    return { suppress: false }
  }

  /** 每轮用户输入后重置 */
  reset(): void {
    this.recent = []
  }

  get currentWindow(): number {
    return this.recent.length
  }
}

// ─── 只读循环追踪器（学自 Reasonix read-only-loop-tracker.ts）──
// 连续 N 次只读工具调用（没有写操作）→ 提示 AI 可能陷入探索循环

export class ReadOnlyLoopTracker {
  private streak = 0
  private readonly threshold: number

  constructor(threshold = 8) {
    this.threshold = Math.max(1, threshold)
  }

  reset(): void { this.streak = 0 }

  /** 返回 true 表示刚刚越过阈值（只在这一次触发）*/
  noteAndCrossedThreshold(isReadOnly: boolean): boolean {
    if (!isReadOnly) {
      this.streak = 0
      return false
    }
    const before = this.streak
    this.streak += 1
    return before < this.threshold && this.streak >= this.threshold
  }

  get currentStreak(): number { return this.streak }
}

// ─── 失败追踪器（学自 Reasonix turn-failure-tracker.ts）──
// 一轮内累计 N 次失败信号 → 建议升级模型或换策略

export class TurnFailureTracker {
  private count = 0
  private readonly threshold: number

  constructor(threshold = 3) {
    this.threshold = threshold
  }

  reset(): void { this.count = 0 }

  noteFailure(reason: string): boolean {
    this.count += 1
    return this.count >= this.threshold
  }

  get currentCount(): number { return this.count }
}
