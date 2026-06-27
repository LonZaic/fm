// ════════════════════════════════════════════════════════════
// cli/remote.ts — fm --remote=<url> 远程引擎模式（HTTP 客户端 + 入口）
// ════════════════════════════════════════════════════════════
// TUI 连接到远程 FM CLI server（fm serve 启动的 HTTP API），
// 所有会话/消息通过 HTTP 调用，本地不跑 Agent 引擎。
//
// 用法:
//   fm --remote=http://127.0.0.1:1738
//   fm --remote=http://192.168.1.100:1738 --session=<id>
//
// 设计:
//   - 远程模式专用 RemoteTui 组件（不污染本地 App）
//   - 复用 ink 视觉风格
//   - SSE 解析：fetch + ReadableStream（不用 EventSource，因为要 POST）
//   - 支持：列会话、创建会话、发消息（流式）、中断
// ════════════════════════════════════════════════════════════
import { render } from 'ink';
import React from 'react';

export interface RemoteTuiOptions {
  remoteUrl: string;
  model?: string;
  sessionId?: string;
}

/** 远程会话列表项（与 server routes/session.ts 输出一致） */
export interface RemoteSessionMeta {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  projectPaths: string[];
  lastPrompt?: string;
  cwd?: string;
}

/** 远程 FM CLI HTTP 客户端 */
export class RemoteFmClient {
  private baseUrl: string;
  private authToken?: string;

  constructor(remoteUrl: string, authToken?: string) {
    this.baseUrl = remoteUrl.replace(/\/$/, '');
    this.authToken = authToken;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.authToken) h['Authorization'] = `Bearer ${this.authToken}`;
    return h;
  }

  async health(): Promise<{ ok: boolean; version: string; sessions: number; uptime: number }> {
    const r = await fetch(`${this.baseUrl}/health`, { headers: this.headers() });
    if (!r.ok) throw new Error(`健康检查失败: ${r.status}`);
    return await r.json() as any;
  }

  async listSessions(): Promise<RemoteSessionMeta[]> {
    const r = await fetch(`${this.baseUrl}/api/sessions`, { headers: this.headers() });
    if (!r.ok) throw new Error(`列会话失败: ${r.status}`);
    const data = await r.json() as any;
    return data.sessions;
  }

  async createSession(name?: string, cwd?: string): Promise<{ id: string; name: string }> {
    const r = await fetch(`${this.baseUrl}/api/sessions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ name, cwd }),
    });
    if (!r.ok) throw new Error(`创建会话失败: ${r.status}`);
    return await r.json() as any;
  }

  async getSession(id: string): Promise<{
    id: string; name: string; messages: any[]; plan: any | null;
  }> {
    const r = await fetch(`${this.baseUrl}/api/sessions/${id}`, { headers: this.headers() });
    if (!r.ok) throw new Error(`获取会话失败: ${r.status}`);
    return await r.json() as any;
  }

  async abortSession(id: string): Promise<void> {
    await fetch(`${this.baseUrl}/api/sessions/${id}/abort`, {
      method: 'POST',
      headers: this.headers(),
    });
  }

  /**
   * 发消息（SSE 流式响应）
   * 调用方提供 onEvent 回调接收每个 SSE 事件
   * 返回 AbortController 用于中断
   */
  sendMessage(
    sessionId: string,
    message: string,
    onEvent: (event: string, data: any) => void,
  ): AbortController {
    const controller = new AbortController();
    (async () => {
      try {
        const r = await fetch(`${this.baseUrl}/api/sessions/${sessionId}/message`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ message }),
          signal: controller.signal,
        });
        if (!r.ok || !r.body) {
          onEvent('error', { error: `HTTP ${r.status}` });
          return;
        }

        // 解析 SSE 流（手动解析，兼容浏览器/Node/Bun）
        const reader = r.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        let dataLines: string[] = [];

        const dispatchEvent = () => {
          if (dataLines.length === 0) return;
          const data = dataLines.join('\n');
          try {
            onEvent(currentEvent, JSON.parse(data));
          } catch {
            onEvent(currentEvent, { raw: data });
          }
          dataLines = [];
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (line.startsWith(':')) continue;  // 心跳注释
            if (line.startsWith('event: ')) {
              dispatchEvent();
              currentEvent = line.slice(7).trim();
            } else if (line.startsWith('data: ')) {
              dataLines.push(line.slice(6));
            } else if (line === '') {
              dispatchEvent();
              currentEvent = 'message';
            }
          }
        }
        dispatchEvent();
      } catch (e: any) {
        if (controller.signal.aborted) {
          onEvent('done', { aborted: true });
        } else {
          onEvent('error', { error: e?.message || String(e) });
        }
      }
    })();
    return controller;
  }
}

/** fm --remote=<url> 命令入口 */
export async function runRemoteTui(opts: RemoteTuiOptions): Promise<void> {
  // 先健康检查，确认远程 server 在线
  const client = new RemoteFmClient(opts.remoteUrl);
  try {
    const health = await client.health();
    console.log(`🔥 已连接到远程 FM CLI server: ${opts.remoteUrl}`);
    console.log(`   版本: ${health.version} · 会话数: ${health.sessions} · 在线时长: ${health.uptime}s`);
    console.log('─'.repeat(60));
  } catch (e: any) {
    console.error(`❌ 无法连接到远程 server: ${opts.remoteUrl}`);
    console.error(`   错误: ${e?.message || e}`);
    console.error(`   提示: 请确认远程主机已运行 \`fm serve\``);
    process.exit(1);
  }

  // 动态 import React 组件（避免在纯 client 模块里加载 ink）
  const { RemoteTui } = await import('./remote-entry.tsx');
  const { waitUntilExit } = render(
    React.createElement(RemoteTui, {
      client,
      initialSessionId: opts.sessionId,
    }),
    {
      exitOnCtrlC: false,
      patchConsole: false,
      incrementalRendering: false,
      alternateScreen: false,
    },
  );

  try {
    await waitUntilExit();
  } catch (err) {
    console.error('运行错误:', err);
    process.exit(1);
  }
}
