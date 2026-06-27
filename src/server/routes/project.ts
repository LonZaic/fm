// ════════════════════════════════════════════════════════════
// routes/project.ts — 项目列表
// ════════════════════════════════════════════════════════════
// GET /api/projects
//   返回所有已知项目 + 当前项目
//   借鉴 opencode /project 路由：返回 id/name/path/lastUsed
// ════════════════════════════════════════════════════════════
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, type RouteMatch } from '../server.ts';
import { listProjects, getCurrentProject, syncProjectsFromPaths } from '../../services/workspace.ts';
import { listAllSessions } from '../../services/sessionService.ts';

export const projectRoute = {
  /** GET /api/projects — 列出所有项目 */
  async list(_req: IncomingMessage, res: ServerResponse, _match: RouteMatch): Promise<void> {
    // 先从历史会话归集一遍（幂等，让最新 cwd 也进表）
    try {
      const sessions = await listAllSessions();
      const paths = sessions
        .map((s: any) => s.cwd)
        .filter((p: unknown): p is string => typeof p === 'string' && p.length > 0);
      paths.push(process.cwd());
      await syncProjectsFromPaths(paths);
    } catch {
      // 归集失败不阻塞列表
    }

    const projects = await listProjects();
    const current = await getCurrentProject();

    json(res, 200, {
      projects: projects.map((p) => ({
        id: p.id,
        name: p.name,
        path: p.path,
        addedAt: p.addedAt,
        lastUsed: p.lastUsed,
      })),
      current: current
        ? {
            id: current.id,
            name: current.name,
            path: current.path,
          }
        : null,
      total: projects.length,
    });
  },
};
