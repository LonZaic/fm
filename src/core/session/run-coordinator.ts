// ============================================================
// 会话运行协调器 — 按 sessionId 串行化 + 中断 + wake 钩子
// ============================================================
// 解决的问题:
//   1. 同一会话并发请求(用户连点发送 / loopcheck 与手动消息撞车)
//      会同时改 ctx.messages → 数据错乱。本协调器按 sessionId 加锁,
//      同会话请求串行,不同会话并发。
//   2. 用户点停止 → 中断当前运行;排队中的后续请求一见信号已 abort
//      立即放弃,避免「点了停止却还在跑下一条」。
//   3. wake 钩子: 子 agent / loopcheck 完成后可登记一次唤醒,
//      供上层决定是否触发 follow-up(本协调器只负责记账,不主动 drain)。
//
// 设计来源: 借鉴 opencode run-coordinator.ts 的
//   run / wake / interrupt 三段式语义。opencode 用 effect/Fiber,
//   本项目不引入 effect,改用 Promise 链 + AbortController 等价实现。
//
// 与 opencode 的语义差异(有意为之):
//   opencode 的 run 在正忙时「加入当前执行」(合流,不单独 drain),
//   由 drain 函数自行从队列取工作。FM CLI 的每次 POST /api/chat 都
//   携带一条必须被处理的用户消息,没有独立队列,因此本协调器的 run
//   总会执行 fn(只是排队等待前一轮结束)。wake 保留为记账钩子。
//
// 中断语义(用 generation 计数器实现,避免「一次 interrupt 永久杀死
// 后续所有 run」的 bug):
//   - 每次interrupt 把会话的 generation +1
//   - 每次 run 记录自己的 myGen = 当前 generation
//   - 排队中的 run 轮到自己时,若 myGen !== 当前 generation → 已被
//     中断过,抛 RunInterruptedError
//   - interrupt 之后新发起的 run 携带新的 generation,正常执行
// ============================================================

/** 单次运行的任务函数: 接收本次运行的 AbortSignal,返回任意结果 */
export type RunFn<R> = (signal: AbortSignal) => Promise<R>

/** 自定义 abort 错误类,方便上层用 instanceof 判断 */
export class RunInterruptedError extends Error {
  readonly sessionId: string
  constructor(sessionId: string) {
    super(`运行已被中断 (session=${sessionId})`)
    this.name = 'RunInterruptedError'
    this.sessionId = sessionId
  }
}

interface SessionState {
  /** 串行链: 上一次 run 的完成 Promise(永不 reject,便于无脑 then) */
  chain: Promise<void>
  /** 当前正在执行那次 run 的中止器(空闲时为 null) */
  current: AbortController | null
  /** 当前轮次结束后是否被 wake 标记过(供上层 drain 决策) */
  pendingWake: boolean
  /** 当前 run 的消息标签(调试/状态栏用,可空) */
  currentLabel: string | null
  /** 中断代次: 每次 interrupt +1。排队中的 run 携带旧代次 → 见弃即抛 */
  generation: number
}

/** 全局协调器单例: sessionId → 状态 */
const states = new Map<string, SessionState>()

function getState(sessionId: string): SessionState {
  let s = states.get(sessionId)
  if (!s) {
    s = {
      chain: Promise.resolve(),
      current: null,
      pendingWake: false,
      currentLabel: null,
      generation: 0,
    }
    states.set(sessionId, s)
  }
  return s
}

/** 当前是否正有运行中任务(调试/状态栏用) */
export function isRunning(sessionId: string): boolean {
  const s = states.get(sessionId)
  return !!s && s.current !== null
}

/** 获取当前运行的 AbortSignal(没有则返回一个已 abort 的信号,安全降级) */
export function currentSignal(sessionId: string): AbortSignal {
  const s = states.get(sessionId)
  return s && s.current ? s.current.signal : AbortSignal.abort()
}

/** 当前运行的消息标签(调试用) */
export function currentLabel(sessionId: string): string | null {
  return states.get(sessionId)?.currentLabel ?? null
}

/**
 * 串行执行一次会话任务。
 *
 * 行为:
 *   - 该会话空闲 → 立即执行 fn
 *   - 该会话正忙 → 排队,等前一轮结束再执行 fn
 *   - 排队期间若被 interrupt → 抛 RunInterruptedError,fn 不会执行
 *   - fn 执行期间若被 interrupt → fn 收到 signal.aborted,自行清理
 *
 * @param sessionId 会话 ID
 * @param fn        任务函数,接收本次 AbortSignal
 * @param label     可选标签(如用户消息预览),用于调试/状态栏
 * @returns fn 的返回值
 * @throws RunInterruptedError 被 interrupt 中断(排队期或 fn 内抛出均可)
 */
export async function run<R>(
  sessionId: string,
  fn: RunFn<R>,
  label?: string,
): Promise<R> {
  const s = getState(sessionId)
  const myGen = s.generation // 捕获当前代次: 若排队期间被 interrupt,代次会变
  const ac = new AbortController()

  // 把本次 run 接到链尾: 必须等前一个 chain 完成后才开始
  const turn = s.chain.then(async () => {
    // 轮到我时,若代次已变(排队期间发生过 interrupt)→ 放弃
    if (myGen !== s.generation) {
      throw new RunInterruptedError(sessionId)
    }
    s.current = ac
    s.currentLabel = label ?? null
    s.pendingWake = false
    try {
      return await fn(ac.signal)
    } finally {
      s.current = null
      s.currentLabel = null
    }
  })

  // 更新链: 无论本次成功/失败,都让后续 run 能继续(吞掉 rejection)
  s.chain = turn.then(
    () => undefined,
    () => undefined,
  )

  return turn
}

/**
 * 中断指定会话的当前运行 + 排队中的运行(对齐 opencode interrupt)。
 *
 * 行为:
 *   1. abort 当前正在执行那次 run 的 AbortController(fn 通过 signal.abandoned 自行清理)
 *   2. generation +1 → 排队中的 run 轮到自己时见代次已变,立即抛 RunInterruptedError
 *   3. 清空 pendingWake
 *
 * interrupt 之后新发起的 run 携带新代次,正常执行(不会被旧 interrupt 误杀)。
 *
 * @returns 是否有运行被中断(当前有运行 或 有排队中的 run)
 */
export function interrupt(sessionId: string): boolean {
  const s = states.get(sessionId)
  if (!s) return false
  let interrupted = false
  if (s.current) {
    try {
      s.current.abort()
    } catch {
      // 忽略重复 abort
    }
    interrupted = true
  }
  // 代次 +1: 排队中的 run 轮到时见代次已变 → 放弃。
  // 即使当前空闲也无妨: 下次 run() 会捕获新代次,正常执行。
  s.generation++
  s.pendingWake = false
  return interrupted
}

/**
 * 登记一次合流唤醒(对齐 opencode wake)。
 *
 * 仅记账: 标记 pendingWake=true。上层 drain 逻辑(如 loopcheck 完成、
 * 子 agent 完成)可调用此函数,然后在自身 run 结束前检查
 * consumeWake() 决定是否触发 follow-up。
 *
 * 若该会话空闲,本函数仍会记账,但语义上 wake 通常在正忙时才有意义。
 */
export function wake(sessionId: string): void {
  const s = getState(sessionId)
  s.pendingWake = true
}

/** 消费(读取并清空)pendingWake 标记。drain 函数用此判断是否要再来一轮。 */
export function consumeWake(sessionId: string): boolean {
  const s = states.get(sessionId)
  if (!s || !s.pendingWake) return false
  s.pendingWake = false
  return true
}

/** 清理会话的所有协调状态(会话被删除时调用) */
export function dispose(sessionId: string): void {
  interrupt(sessionId)
  states.delete(sessionId)
}
