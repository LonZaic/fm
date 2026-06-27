// ============================================================
// services/agentActivity.ts — Agent 运行态全局闸门
//
// 核心职责：
//   所有"后台/自动 AI 调用"（whisper、episodic 归档、memory 压缩等）
//   必须先检查 isAgentActive()，用户暂停/退出后立即停止烧钱。
//
// 设计原则：
//   1. 单一真源：只有 runAgent() 开始时 setActive(true)，结束/abort 时 setActive(false)
//   2. 同步检查：所有后台 AI 调用前同步检查，不等异步
//   3. 退出立即终止：process.on('exit') / SIGINT / abort 都会触发 setActive(false)
// ============================================================

let active = false
let abortFlag = false  // 用户主动暂停/退出（更强：连归档都跳过）

const listeners = new Set<(active: boolean) => void>()

/** Agent 主循环开始 → 调用 */
export function setActive(v: boolean): void {
  const prev = active
  active = v
  if (v) abortFlag = false  // 重新开始时清除 abort
  if (prev !== v) {
    for (const fn of listeners) {
      try { fn(v) } catch {}
    }
  }
}

/** 用户主动暂停/退出 → 调用（比 setActive(false) 更强） */
export function setAborted(): void {
  abortFlag = true
  active = false
  for (const fn of listeners) {
    try { fn(false) } catch {}
  }
}

/** Agent 是否正在运行（可触发后台辅助 AI） */
export function isAgentActive(): boolean {
  return active && !abortFlag
}

/** 用户是否已主动暂停/退出（连归档都应跳过） */
export function isAborted(): boolean {
  return abortFlag
}

/** 监听运行态变化 */
export function onActiveChange(fn: (active: boolean) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// ── 进程级保护：退出/崩溃时也标记 ──
process.on('exit', () => setAborted())
process.on('SIGINT', () => setAborted())
process.on('SIGTERM', () => setAborted())
process.on('uncaughtException', () => setAborted())
