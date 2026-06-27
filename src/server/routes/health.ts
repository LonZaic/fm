// ════════════════════════════════════════════════════════════
// routes/health.ts — 健康检查
// ════════════════════════════════════════════════════════════
// GET /health → { ok: true, version, uptime, sessions: N }
//
// IDE 插件 / 外部程序用它判断 FM CLI server 是否在线。
// 同时返回一些基本运行时信息，方便调试。
// ════════════════════════════════════════════════════════════
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, type RouteMatch } from '../server.ts';
import { listAllSessions } from '../../services/sessionService.ts';

const START_TIME = Date.now();
const FM_CLI_VERSION = '1.0.0';

export async function healthRoute(
  _req: IncomingMessage,
  res: ServerResponse,
  _match: RouteMatch,
): Promise<void> {
  let sessionCount = 0;
  try {
    const sessions = await listAllSessions();
    sessionCount = sessions.length;
  } catch {
    // DB 未就绪也算健康（首次启动可能尚未迁移）
  }

  json(res, 200, {
    ok: true,
    version: FM_CLI_VERSION,
    uptime: Math.floor((Date.now() - START_TIME) / 1000),
    sessions: sessionCount,
    timestamp: Date.now(),
  });
}
