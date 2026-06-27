// ============================================================
// 上下文版本化(epoch)— 检测会话状态在子任务执行期间是否被改动
// ============================================================
// 解决的问题:
//   子 agent(spawn_agent)/ loopcheck / 长工具在执行时,主会话的
//   ctx.messages 可能被另一条用户消息或别的 agent 改动。子任务拿到的
//   快照已过期,直接把结果写回会覆盖新增内容。
//
// 解决思路(借鉴 opencode context-epoch.ts 的 baseline + reconcile):
//   - 每次会话状态变更(save / push 消息 / 改 plan)→ bumpEpoch
//   - 子任务开始前 captureEpoch → 得到一个父快照版本号
//   - 子任务结束后 isStale(parentEpoch) → 若版本号变了,说明主会话已变,
//     触发 reconcile(把子任务结果合并进最新 ctx,而非直接覆盖)
//
// 与 opencode 的差异:
//   opencode 用 SQLite 表存 baseline/snapshot,支持跨进程恢复。
//   FM CLI 的子 agent 都在同进程内,内存计数器够用;若跨进程需要,
//   未来可落库到 sessions.metadata.epoch 字段(已预留)。
//
// reconcile 钩子:
//   registerReconciler(fn) 注册一个会话级回调,在 isStale 为真时被调用,
//   由上层(chat.ts / spawn_agent)决定如何合并。默认无操作。
// ============================================================

/** 单个会话的 epoch 状态 */
interface EpochState {
  /** 当前版本号,从 1 开始递增 */
  epoch: number
}

const states = new Map<string, EpochState>()

function getState(sessionId: string): EpochState {
  let s = states.get(sessionId)
  if (!s) {
    s = { epoch: 1 }
    states.set(sessionId, s)
  }
  return s
}

/** 获取当前 epoch(从未接触过的会话返回 1) */
export function getCurrentEpoch(sessionId: string): number {
  return getState(sessionId).epoch
}

/**
 * 推进 epoch — 任何会话状态变更(save / push 消息 / 改 plan)后调用。
 * @returns 推进后的新 epoch
 */
export function bumpEpoch(sessionId: string): number {
  const s = getState(sessionId)
  s.epoch++
  return s.epoch
}

/** 捕获当前 epoch 作为快照基线(子任务开始前调用) */
export function captureEpoch(sessionId: string): number {
  return getCurrentEpoch(sessionId)
}

/**
 * 判断从 capturedEpoch 至今会话是否已过期(主会话被改过)。
 * @returns true 表示 capturedEpoch 已落后于当前 epoch
 */
export function isStale(sessionId: string, capturedEpoch: number): boolean {
  return getCurrentEpoch(sessionId) !== capturedEpoch
}

// ─── reconcile 钩子 ─────────────────────────────────────────

export type Reconciler = (
  sessionId: string,
  capturedEpoch: number,
  currentEpoch: number,
  payload: unknown,
) => void | Promise<void>

const reconcilers: Reconciler[] = []

/**
 * 注册一个 reconcile 回调。在子任务结束发现过期时由 maybeReconcile 调用。
 * 多个 reconciler 会被依次调用(用于不同子系统各自处理)。
 */
export function registerReconciler(fn: Reconciler): void {
  reconcilers.push(fn)
}

/** 清空所有 reconciler(测试用) */
export function clearReconcilers(): void {
  reconcilers.length = 0
}

/**
 * 子任务结束时的统一入口: 若会话已过期,依次调用已注册的 reconciler。
 *
 * @param sessionId    会话 ID
 * @param capturedEpoch 子任务开始前捕获的 epoch
 * @param payload       透传给 reconciler 的子任务结果(由调用方自定义结构)
 * @returns 是否触发了 reconcile(true 表示已过期并调用了 reconciler)
 */
export async function maybeReconcile(
  sessionId: string,
  capturedEpoch: number,
  payload?: unknown,
): Promise<boolean> {
  const currentEpoch = getCurrentEpoch(sessionId)
  if (currentEpoch === capturedEpoch) return false
  for (const fn of reconcilers) {
    try {
      await fn(sessionId, capturedEpoch, currentEpoch, payload)
    } catch {
      // 单个 reconciler 失败不影响其他,但应记日志(此处静默,由调用方观测)
    }
  }
  return true
}

/**
 * 包裹一段子任务: 自动捕获 epoch,执行 fn,结束后若过期则 reconcile。
 *
 * 典型用法(spawn_agent):
 *   const result = await withEpoch(sessionId, subAgentTask, async (r) => {
 *     await maybeReconcile(sessionId, capturedEpoch, r)
 *   })
 *
 * @param fn 子任务函数,接收 capturedEpoch
 * @param after fn 完成后的回调,在此调用 maybeReconcile
 * @returns fn 的返回值
 */
export async function withEpoch<R>(
  sessionId: string,
  fn: (capturedEpoch: number) => Promise<R>,
  after?: (result: R, capturedEpoch: number) => Promise<void>,
): Promise<R> {
  const captured = captureEpoch(sessionId)
  const result = await fn(captured)
  if (after) await after(result, captured)
  return result
}

/** 清理会话的 epoch 状态(会话删除时调用) */
export function dispose(sessionId: string): void {
  states.delete(sessionId)
}
