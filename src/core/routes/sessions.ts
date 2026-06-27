// ============================================================
// /api/sessions — 会话 CRUD
// ============================================================
import { listSessions, loadSession, deleteSession, saveSession } from '../session.js'
import { getSessionContext, removeSession } from '../session-context.js'
import { createEmptyMemoryDoc } from '../types.js'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  })
}

export async function sessionsHandler(req: Request, path: string): Promise<Response> {
  // GET /api/sessions — 列出所有会话
  if (path === '/api/sessions' && req.method === 'GET') {
    const list = await listSessions()
    return json(list)
  }

  // POST /api/sessions — 创建新会话
  if (path === '/api/sessions' && req.method === 'POST') {
    const body = await req.json().catch(() => ({})) as { id?: string }
    const id = body.id || `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const ctx = getSessionContext(id)
    await saveSession(id, ctx.messages, ctx.plan, ctx.memoryDoc)
    return json({ id, name: '新会话', updatedAt: Date.now() })
  }

  // 解析 /api/sessions/:id
  const idMatch = path.match(/^\/api\/sessions\/(.+)$/)
  if (!idMatch) return json({ error: 'Not Found' }, 404)
  const id = idMatch[1]!

  // GET /api/sessions/:id — 加载会话
  if (req.method === 'GET') {
    const data = await loadSession(id)
    if (!data) return json({ error: '会话不存在' }, 404)
    const ctx = getSessionContext(id)
    ctx.messages = data.messages
    ctx.plan = data.plan
    ctx.memoryDoc = data.memoryDoc
    return json(data)
  }

  // DELETE /api/sessions/:id — 删除会话
  if (req.method === 'DELETE') {
    await deleteSession(id)
    removeSession(id)
    return json({ ok: true })
  }

  // PUT /api/sessions/:id — 保存会话
  if (req.method === 'PUT') {
    const ctx = getSessionContext(id)
    await saveSession(id, ctx.messages, ctx.plan, ctx.memoryDoc)
    return json({ ok: true })
  }

  return json({ error: 'Method Not Allowed' }, 405)
}
