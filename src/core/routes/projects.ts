// ============================================================
// /api/projects — 多项目管理 CRUD
// ============================================================
// 路由:
//   GET    /api/projects           列出所有项目
//   GET    /api/projects/current   当前项目
//   POST   /api/projects           添加项目  { path, name? }
//   POST   /api/projects/switch    切换项目  { query }
//   DELETE /api/projects           移除项目  { path }
//   POST   /api/projects/sync      从历史会话归集项目
//
// 前端用这套 API 渲染项目切换标签 + 按项目过滤会话列表。
// ============================================================
import {
  listProjects,
  getCurrentProject,
  addProject,
  switchProject,
  removeProject,
  findProject,
  syncProjectsFromPaths,
} from '../../services/workspace.ts'
import { listSessions } from '../session.js'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  })
}

export async function projectsHandler(req: Request, path: string): Promise<Response> {
  // GET /api/projects — 列出所有
  if (path === '/api/projects' && req.method === 'GET') {
    const projects = await listProjects()
    const current = await getCurrentProject()
    return json({ projects, current })
  }

  // GET /api/projects/current — 当前项目
  if (path === '/api/projects/current' && req.method === 'GET') {
    const current = await getCurrentProject()
    return json({ current })
  }

  // POST /api/projects — 添加
  if (path === '/api/projects' && req.method === 'POST') {
    const body = await req.json().catch(() => ({})) as { path?: string; name?: string }
    if (!body.path) return json({ error: '缺少 path' }, 400)
    try {
      const entry = await addProject(body.path, body.name)
      return json({ project: entry })
    } catch (e: any) {
      return json({ error: e?.message || String(e) }, 400)
    }
  }

  // POST /api/projects/switch — 切换
  if (path === '/api/projects/switch' && req.method === 'POST') {
    const body = await req.json().catch(() => ({})) as { query?: string }
    if (!body.query) return json({ error: '缺少 query' }, 400)
    try {
      // 先查已知项目,没找到当作路径直接 switch
      const target = await findProject(body.query)
      const entry = await switchProject(target?.path || body.query)
      return json({ project: entry })
    } catch (e: any) {
      return json({ error: e?.message || String(e) }, 400)
    }
  }

  // DELETE /api/projects — 移除
  if (path === '/api/projects' && req.method === 'DELETE') {
    const body = await req.json().catch(() => ({})) as { path?: string }
    if (!body.path) return json({ error: '缺少 path' }, 400)
    const target = await findProject(body.path)
    if (!target) return json({ error: '未找到项目' }, 404)
    const ok = await removeProject(target.path)
    return json({ ok })
  }

  // POST /api/projects/sync — 从历史会话归集
  if (path === '/api/projects/sync' && req.method === 'POST') {
    const sessions = await listSessions()
    const paths = sessions.map(s => s.cwd).filter((p): p is string => !!p)
    paths.push(process.cwd())
    const added = await syncProjectsFromPaths(paths)
    const projects = await listProjects()
    return json({ added, total: projects.length })
  }

  return json({ error: 'Not Found' }, 404)
}
