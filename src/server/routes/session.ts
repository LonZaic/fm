// ════════════════════════════════════════════════════════════
// routes/session.ts — 会话 CRUD + 列表 + resume + abort
// ════════════════════════════════════════════════════════════
// 路由:
//   GET    /api/sessions              列出所有会话
//   POST   /api/sessions              创建新会话（返回空会话 ID）
//   GET    /api/sessions/:id          获取会话详情（含全部消息）
//   DELETE /api/sessions/:id          删除会话
//   POST   /api/sessions/:id/resume   加载会话到内存（为后续 message 做准备）
//   POST   /api/sessions/:id/abort    中断当前会话的 Agent 运行
//
// 设计要点:
//   - 与 TUI 共用 sessionService（同一套数据持久层）
//   - 内存中维护"已激活的会话上下文" — SessionContext（messages / plan / memoryDoc）
//     这样 message 路由可以直接复用，不必每次都从 DB 重新加载
//   - 同时支持"无状态"调用：如果内存没有，自动从 DB hydrate
// ════════════════════════════════════════════════════════════
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, error, readJsonBody, type RouteMatch } from '../server.ts';
import {
  listAllSessions,
  loadSessionById,
  saveCurrentSession,
  deleteSessionById,
  type SessionData,
} from '../../services/sessionService.ts';
import { getSessionContext, hydrateSession, type SessionContext } from '../../core/session-context.ts';
import * as coordinator from '../../core/session/run-coordinator.ts';
import { rewindToLatest } from '../../core/agent/file-history.ts';

/** 生成新 session ID（与 useSession.ts 一致风格） */
function newSessionId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 内存中的活跃会话上下文 — sessionId → SessionContext */
const activeContexts = new Map<string, SessionContext>();

/** 获取或加载会话上下文 */
async function getOrLoadContext(sessionId: string): Promise<SessionContext> {
  // hydrateSession 先 getSessionContext（必返回非空），内存空时再从 DB 恢复
  return await hydrateSession(sessionId);
}

/** 把 SessionData 转成对外 JSON（去掉内部字段） */
function sessionDataToJson(data: SessionData): Record<string, unknown> {
  return {
    id: data.id,
    name: data.name,
    messages: data.messages,
    plan: data.plan,
    memoryDoc: data.memoryDoc,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    projectPaths: data.projectPaths,
  };
}

/** 把 SessionMeta 列表项转成对外 JSON */
function sessionMetaToJson(m: Awaited<ReturnType<typeof listAllSessions>>[number]): Record<string, unknown> {
  return {
    id: m.id,
    name: m.name,
    updatedAt: m.updatedAt,
    createdAt: m.createdAt,
    projectPaths: m.projectPaths,
    lastPrompt: m.lastPrompt,
    projectId: m.projectId,
    cwd: m.cwd,
  };
}

export const sessionRoutes = {
  /** GET /api/sessions — 列出所有会话 */
  async list(_req: IncomingMessage, res: ServerResponse, _match: RouteMatch): Promise<void> {
    const sessions = await listAllSessions();
    json(res, 200, {
      sessions: sessions.map(sessionMetaToJson),
      total: sessions.length,
    });
  },

  /** POST /api/sessions — 创建新会话 */
  async create(req: IncomingMessage, res: ServerResponse, _match: RouteMatch): Promise<void> {
    const body = (await readJsonBody(req)) as { name?: string; cwd?: string } | undefined;
    const id = newSessionId();
    const name = body?.name || `会话 ${new Date().toLocaleString('zh-CN')}`;
    const cwd = body?.cwd || process.cwd();

    // 创建空会话上下文（不立即写库，等第一条消息时再保存）
    // getSessionContext 保证返回非空上下文
    const ctx = getSessionContext(id);
    activeContexts.set(id, ctx);

    json(res, 201, {
      id,
      name,
      cwd,
      createdAt: Date.now(),
      message: '会话已创建，调用 POST /api/sessions/:id/message 发送第一条消息',
    });
  },

  /** GET /api/sessions/:id — 获取会话详情（含全部消息） */
  async get(_req: IncomingMessage, res: ServerResponse, match: RouteMatch): Promise<void> {
    const { id } = match.params;
    const data = await loadSessionById(id);
    if (!data) {
      error(res, 404, `会话 ${id} 不存在`);
      return;
    }
    json(res, 200, sessionDataToJson(data));
  },

  /** DELETE /api/sessions/:id — 删除会话 */
  async delete(_req: IncomingMessage, res: ServerResponse, match: RouteMatch): Promise<void> {
    const { id } = match.params;
    const ok = await deleteSessionById(id);
    if (!ok) {
      error(res, 404, `会话 ${id} 不存在`);
      return;
    }
    activeContexts.delete(id);
    json(res, 200, { ok: true, deleted: id });
  },

  /** POST /api/sessions/:id/resume — 恢复会话（加载到内存） */
  async resume(_req: IncomingMessage, res: ServerResponse, match: RouteMatch): Promise<void> {
    const { id } = match.params;
    const ctx = await getOrLoadContext(id);
    json(res, 200, {
      ok: true,
      sessionId: id,
      messageCount: ctx.messages.length,
      hasPlan: ctx.plan !== null,
      resumedAt: Date.now(),
    });
  },

  /** POST /api/sessions/:id/abort — 中断当前会话的 Agent 运行 */
  async abort(_req: IncomingMessage, res: ServerResponse, match: RouteMatch): Promise<void> {
    const { id } = match.params;
    try {
      const ctx = getSessionContext(id);
      if (ctx.abortController) {
        ctx.abortController.abort();
        ctx.abortController = null;
      }
      // 协调器中断：清空排队中的 run + abort 当前轮次
      coordinator.interrupt(id);
      // 回滚 in-flight 写操作，保证文件系统干净
      let rolledBack = 0;
      try {
        const changed = await rewindToLatest();
        rolledBack = changed.length;
      } catch {
        // 回滚失败不阻塞中断响应
      }
      json(res, 200, { ok: true, sessionId: id, aborted: true, rolledBack });
    } catch (e: any) {
      error(res, 500, `中断失败: ${e?.message || e}`);
    }
  },
};

/** 暴露给 message 路由使用 */
export { activeContexts, getOrLoadContext };
