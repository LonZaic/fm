// ════════════════════════════════════════════════════════════
// core/mcp/reconnect.ts — MCP server 自动重连
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code 的 MCP reconnect 策略：
//   - 检测到连接断开 → 指数退避重连
//   - 最大重试次数 10，最大间隔 60s
//   - 重连成功后恢复工具列表
//   - 支持 /mcp reconnect <server> 手动触发
// ════════════════════════════════════════════════════════════
import { ChildProcess } from 'child_process';
import { EventEmitter } from 'events';

export type McpConnectionState =
  | 'connected'
  | 'disconnected'
  | 'reconnecting'
  | 'failed';

export interface McpConnection {
  serverId: string;
  state: McpConnectionState;
  process: ChildProcess | null;
  lastConnectedAt: number | null;
  retryCount: number;
  lastError: string | null;
}

const connections = new Map<string, McpConnection>();
const emitter = new EventEmitter();

/** 注册一个 MCP 连接 */
export function registerConnection(serverId: string, proc: ChildProcess | null): McpConnection {
  const conn: McpConnection = {
    serverId,
    state: 'connected',
    process: proc,
    lastConnectedAt: Date.now(),
    retryCount: 0,
    lastError: null,
  };
  connections.set(serverId, conn);

  if (proc) {
    proc.on('exit', (code) => {
      const c = connections.get(serverId);
      if (!c) return;
      c.state = 'disconnected';
      c.lastError = `进程退出 (code=${code})`;
      c.process = null;
      emitter.emit('stateChange', c);
      // 自动重连
      autoReconnect(serverId).catch(() => {});
    });
    proc.on('error', (err) => {
      const c = connections.get(serverId);
      if (!c) return;
      c.lastError = err.message;
      emitter.emit('stateChange', c);
    });
  }
  return conn;
}

/** 获取连接状态 */
export function getConnection(serverId: string): McpConnection | undefined {
  return connections.get(serverId);
}

/** 列出所有连接 */
export function listConnections(): McpConnection[] {
  return Array.from(connections.values());
}

/** 监听状态变化 */
export function onStateChange(handler: (conn: McpConnection) => void): void {
  emitter.on('stateChange', handler);
}

// ─── 自动重连 ─────────────────────────────────────────────

const MAX_RETRIES = 10;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 60_000;

/** 重连需要的启动函数（由调用方注入） */
let startServerFn: ((serverId: string) => Promise<ChildProcess | null>) | null = null;

export function setStartServerFn(fn: (serverId: string) => Promise<ChildProcess | null>): void {
  startServerFn = fn;
}

/** 指数退避重连 */
async function autoReconnect(serverId: string): Promise<void> {
  const conn = connections.get(serverId);
  if (!conn) return;
  if (!startServerFn) return;

  while (conn.retryCount < MAX_RETRIES) {
    conn.retryCount++;
    conn.state = 'reconnecting';
    emitter.emit('stateChange', conn);

    const delay = Math.min(BASE_DELAY_MS * Math.pow(2, conn.retryCount - 1), MAX_DELAY_MS);
    await new Promise((r) => setTimeout(r, delay));

    try {
      const proc = await startServerFn(serverId);
      if (proc) {
        conn.state = 'connected';
        conn.process = proc;
        conn.lastConnectedAt = Date.now();
        conn.retryCount = 0;
        conn.lastError = null;
        emitter.emit('stateChange', conn);
        return;
      }
    } catch (e: any) {
      conn.lastError = e?.message || String(e);
    }
  }

  conn.state = 'failed';
  emitter.emit('stateChange', conn);
}

/** 手动重连 */
export async function reconnect(serverId: string): Promise<boolean> {
  if (!startServerFn) return false;
  const conn = connections.get(serverId);
  if (!conn) return false;

  conn.retryCount = 0;
  try {
    const proc = await startServerFn(serverId);
    if (proc) {
      conn.state = 'connected';
      conn.process = proc;
      conn.lastConnectedAt = Date.now();
      conn.lastError = null;
      emitter.emit('stateChange', conn);
      return true;
    }
  } catch (e: any) {
    conn.lastError = e?.message || String(e);
  }
  return false;
}

/** 断开连接 */
export function disconnect(serverId: string): void {
  const conn = connections.get(serverId);
  if (!conn) return;
  conn.process?.kill();
  conn.process = null;
  conn.state = 'disconnected';
  emitter.emit('stateChange', conn);
}
