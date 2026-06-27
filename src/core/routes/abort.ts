// ============================================================
// POST /api/abort — 中断当前运行
// ============================================================
// 中断时回滚 in-flight 写操作，保证文件系统处于干净状态。
// 学自 CC 的 useCancelRequest.ts: 中断优先级 > 工具执行，
// 但已写入的半成品文件必须回滚，否则下次启动会读到脏数据。
import { getSessionContext } from '../session-context.js'
import { rewindToLatest } from '../agent/file-history.js'
import * as coordinator from '../session/run-coordinator.js'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function abortHandler(req: Request): Promise<Response> {
  const body = await req.json() as { sessionId: string }
  const { sessionId } = body

  if (!sessionId) {
    return new Response(JSON.stringify({ error: '缺少 sessionId' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...cors },
    })
  }

  const ctx = getSessionContext(sessionId)
  if (ctx.abortController) {
    ctx.abortController.abort()
    ctx.abortController = null
  }
  // 协调器中断: 清空排队中的 run + abort 当前轮次的协调器信号
  // (协调器信号经 chat.ts 联动到 abortController,故上面已停当前 agent;
  //  这里再 interrupt 主要是为了让排队中的 run 也立即放弃)
  coordinator.interrupt(sessionId)

  // ═══ 中断恢复: 回滚 in-flight 写操作 ═══
  // abort 触发后，main.ts 的 signal.aborted 检查会 break 循环，
  // 但当前轮次可能已经有部分文件被写入了（工具执行到一半）。
  // 这里回滚到最近一个完整快照，确保文件系统干净。
  let rolledBack = 0
  try {
    const changed = await rewindToLatest()
    rolledBack = changed.length
  } catch {
    // 回滚失败不阻塞中断响应
  }

  return new Response(JSON.stringify({ ok: true, rolledBack }), {
    headers: { 'Content-Type': 'application/json', ...cors },
  })
}
