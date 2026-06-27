// ============================================================
// POST /api/permission — 权限确认回调
// ============================================================
import { getSessionContext } from '../session-context.js'
import { appendFile } from 'fs/promises'
import { join } from 'path'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/** 审计日志文件路径 */
const AUDIT_LOG = join(process.cwd(), '.forgemeteor', 'permission-audit.log')

/**
 * 写入审计日志
 */
async function writeAudit(entry: {
  sessionId: string
  permissionId: string
  toolName: string
  approved: boolean
  allowSession: boolean
  timestamp: number
}) {
  try {
    const line = JSON.stringify(entry) + '\n'
    await appendFile(AUDIT_LOG, line)
  } catch {
    // 审计日志写入失败不影响主流程
  }
}

export async function permissionHandler(req: Request): Promise<Response> {
  const body = await req.json() as {
    sessionId: string
    permissionId: string
    approved: boolean
    allowSession?: boolean
  }
  const { sessionId, permissionId, approved, allowSession } = body

  if (!sessionId || !permissionId) {
    return new Response(JSON.stringify({ error: '缺少参数' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...cors },
    })
  }

  const ctx = getSessionContext(sessionId)

  // allowSession: 后续操作自动批准
  if (approved && allowSession) {
    ctx.allowAll = true
  }

  const pending = ctx.pendingPermissions.get(permissionId)

  if (!pending) {
    // 过期但也写入审计日志
    await writeAudit({
      sessionId,
      permissionId,
      toolName: 'unknown(expired)',
      approved: false,
      allowSession: false,
      timestamp: Date.now(),
    })
    return new Response(JSON.stringify({ error: '权限请求已过期（超过30秒）' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json', ...cors },
    })
  }

  // 审计日志
  await writeAudit({
    sessionId,
    permissionId,
    toolName: pending.toolCall?.name || 'unknown',
    approved,
    allowSession: allowSession || false,
    timestamp: Date.now(),
  })

  pending.resolve(approved)
  ctx.pendingPermissions.delete(permissionId)

  return new Response(JSON.stringify({ ok: true, allowSession: allowSession || false }), {
    headers: { 'Content-Type': 'application/json', ...cors },
  })
}
