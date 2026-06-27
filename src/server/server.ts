// ════════════════════════════════════════════════════════════
// server/server.ts — FM CLI HTTP API Server（IDE 集成基础）
// ════════════════════════════════════════════════════════════
// 设计原则（借鉴 opencode server/server.ts + Node 内置 http）:
//   1. 不引 express，纯 Node http 模块（Bun 完全兼容）
//   2. 路由按文件组织: routes/health.ts、session.ts、message.ts...
//   3. TUI 与 server 共用同一套 services（sessionService / agentService）
//      只是入口不同: TUI 直接调函数，server 通过 HTTP 暴露同样的能力
//   4. 统一的错误处理 + CORS + JSON 序列化
//   5. SSE 流式响应（用于消息流式输出）
//
// 启动:
//   fm serve                   # 默认 127.0.0.1:1738
//   fm serve --port=8080       # 自定义端口
//   fm serve --host=0.0.0.0    # 允许远程访问
//
// 路由表:
//   GET    /health                      健康检查
//   GET    /api/sessions                列出所有会话
//   POST   /api/sessions                创建新会话
//   GET    /api/sessions/:id            获取会话详情（含消息）
//   DELETE /api/sessions/:id            删除会话
//   POST   /api/sessions/:id/resume     恢复会话（加载到内存）
//   POST   /api/sessions/:id/message    发消息（SSE 流式响应）
//   POST   /api/sessions/:id/abort      中断当前 Agent 运行
//   GET    /api/projects                列出已知项目
//   GET    /api/models                  列出所有可用模型
//   GET    /api/providers               列出所有 provider
// ════════════════════════════════════════════════════════════
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { healthRoute } from './routes/health.ts';
import { sessionRoutes } from './routes/session.ts';
import { messageRoute } from './routes/message.ts';
import { projectRoute } from './routes/project.ts';
import { modelRoute } from './routes/model.ts';

export interface ServerOptions {
  host?: string;
  port?: number;
  /** 可选鉴权 token（设置后请求需带 Authorization: Bearer <token>） */
  authToken?: string;
}

export interface ServerHandle {
  host: string;
  port: number;
  url: string;
  server: Server;
  stop(): Promise<void>;
}

/** CORS 头 — IDE 插件、Web 端、外部程序都能调用 */
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Session-Id',
  'Access-Control-Max-Age': '86400',
};

/** 统一 JSON 响应 */
export function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload).toString(),
    ...CORS_HEADERS,
  });
  res.end(payload);
}

/** 统一错误响应 */
export function error(res: ServerResponse, status: number, message: string, details?: unknown): void {
  json(res, status, { error: message, details });
}

/** 读取请求 body 并解析 JSON */
export async function readJsonBody(req: IncomingMessage, maxBytes = 10 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error(`请求体超过 ${maxBytes} 字节限制`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (e: any) {
        reject(new Error(`JSON 解析失败: ${e?.message || e}`));
      }
    });
    req.on('error', reject);
  });
}

/** 鉴权检查（若启用 authToken） */
function checkAuth(req: IncomingMessage, authToken?: string): boolean {
  if (!authToken) return true;
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return token === authToken;
}

/** 路由匹配器 — 简单的 path 模板匹配 */
export interface RouteMatch {
  params: Record<string, string>;
  query: URLSearchParams;
}

/**
 * 匹配路径模板，例如:
 *   matchPath('/api/sessions/abc/resume', '/api/sessions/:id/resume')
 *   → { params: { id: 'abc' }, query: ... }
 */
export function matchPath(actualPath: string, template: string, query: URLSearchParams): RouteMatch | null {
  const actualParts = actualPath.split('/').filter(Boolean);
  const templateParts = template.split('/').filter(Boolean);
  if (actualParts.length !== templateParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < templateParts.length; i++) {
    const tp = templateParts[i]!;
    const ap = actualParts[i]!;
    if (tp.startsWith(':')) {
      params[tp.slice(1)] = decodeURIComponent(ap);
    } else if (tp !== ap) {
      return null;
    }
  }
  return { params, query };
}

/** 启动 HTTP API server */
export async function startServer(opts: ServerOptions = {}): Promise<ServerHandle> {
  const host = opts.host ?? '127.0.0.1';
  const port = opts.port ?? 1738;

  const server = createServer(async (req, res) => {
    try {
      // CORS 预检
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }

      // 鉴权
      if (!checkAuth(req, opts.authToken)) {
        error(res, 401, '未授权：请提供正确的 Authorization Bearer token');
        return;
      }

      const url = new URL(req.url || '/', `http://${host}:${port}`);
      const path = url.pathname;
      const query = url.searchParams;
      const method = req.method || 'GET';

      // ── 健康检查 ──
      if (matchPath(path, '/health', query) && method === 'GET') {
        await healthRoute(req, res, { params: {}, query });
        return;
      }

      // ── 会话路由 ──
      // GET /api/sessions
      if (matchPath(path, '/api/sessions', query) && method === 'GET') {
        await sessionRoutes.list(req, res, { params: {}, query });
        return;
      }
      // POST /api/sessions
      if (matchPath(path, '/api/sessions', query) && method === 'POST') {
        await sessionRoutes.create(req, res, { params: {}, query });
        return;
      }
      // GET /api/sessions/:id
      const oneMatch = matchPath(path, '/api/sessions/:id', query);
      if (oneMatch && method === 'GET') {
        await sessionRoutes.get(req, res, oneMatch);
        return;
      }
      // DELETE /api/sessions/:id
      if (oneMatch && method === 'DELETE') {
        await sessionRoutes.delete(req, res, oneMatch);
        return;
      }
      // POST /api/sessions/:id/resume
      const resumeMatch = matchPath(path, '/api/sessions/:id/resume', query);
      if (resumeMatch && method === 'POST') {
        await sessionRoutes.resume(req, res, resumeMatch);
        return;
      }
      // POST /api/sessions/:id/message
      const msgMatch = matchPath(path, '/api/sessions/:id/message', query);
      if (msgMatch && method === 'POST') {
        await messageRoute(req, res, msgMatch);
        return;
      }
      // POST /api/sessions/:id/abort
      const abortMatch = matchPath(path, '/api/sessions/:id/abort', query);
      if (abortMatch && method === 'POST') {
        await sessionRoutes.abort(req, res, abortMatch);
        return;
      }

      // ── 项目路由 ──
      if (matchPath(path, '/api/projects', query) && method === 'GET') {
        await projectRoute.list(req, res, { params: {}, query });
        return;
      }

      // ── 模型 / Provider 路由 ──
      if (matchPath(path, '/api/models', query) && method === 'GET') {
        await modelRoute.listModels(req, res, { params: {}, query });
        return;
      }
      if (matchPath(path, '/api/providers', query) && method === 'GET') {
        await modelRoute.listProviders(req, res, { params: {}, query });
        return;
      }

      // ── 404 ──
      error(res, 404, `路由不存在: ${method} ${path}`);
    } catch (e: any) {
      // 兜底：路由处理器未捕获的异常
      try {
        error(res, 500, '服务器内部错误', e?.message || String(e));
      } catch {
        // res 已写入，忽略
      }
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const handle: ServerHandle = {
        host,
        port,
        url: `http://${host}:${port}`,
        server,
        stop: () => new Promise<void>((resolveStop, rejectStop) => {
          server.close((err) => (err ? rejectStop(err) : resolveStop()));
        }),
      };
      resolve(handle);
    });
  });
}

export { CORS_HEADERS };
