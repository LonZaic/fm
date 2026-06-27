// ════════════════════════════════════════════════════════════
// services/lsp/lspClient.ts — 轻量 LSP 客户端
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code LSPClient.ts，简化版：
//   - 启动 typescript-language-server 子进程
//   - JSON-RPC over stdio
//   - 支持：诊断 / 补全 / 定义跳转 / hover
//   - 单例：全局一个 server，多文件复用
//
// 用法：
//   const client = await getLSPClient('/path/to/project');
//   await client.openFile('/path/to/file.ts');
//   const diagnostics = await client.getDiagnostics('/path/to/file.ts');
//   const completions = await client.getCompletions('/path/to/file.ts', { line: 10, character: 5 });
// ════════════════════════════════════════════════════════════
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';

// ─── LSP 类型（简化） ─────────────────────────────────────
export interface Position {
  line: number;       // 0-based
  character: number;  // 0-based
}

export interface Range {
  start: Position;
  end: Position;
}

export interface Diagnostic {
  range: Range;
  severity: 'error' | 'warning' | 'information' | 'hint';
  message: string;
  source?: string;
  code?: string;
}

export interface CompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string;
  insertText?: string;
}

export interface Location {
  uri: string;
  range: Range;
}

export interface Hover {
  contents: string;
  range?: Range;
}

// ─── JSON-RPC over stdio ─────────────────────────────────
class JSONRPCClient {
  private proc: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private buffer = '';
  private notificationHandlers = new Map<string, (params: any) => void>();

  constructor(command: string, args: string[], cwd: string) {
    this.proc = spawn(command, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    });

    this.proc.stdout.on('data', (chunk: Buffer) => this.onData(chunk));
    this.proc.stderr.on('data', () => {
      // LSP server 日志，忽略
    });
    this.proc.on('error', (e) => {
      for (const { reject } of this.pending.values()) {
        reject(e);
      }
      this.pending.clear();
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf-8');
    while (true) {
      // 解析 Content-Length 头
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;

      const header = this.buffer.slice(0, headerEnd);
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        this.buffer = this.buffer.slice(headerEnd + 4);
        continue;
      }
      const len = parseInt(match[1]!, 10);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + len) return;

      const body = this.buffer.slice(bodyStart, bodyStart + len);
      this.buffer = this.buffer.slice(bodyStart + len);

      try {
        const msg = JSON.parse(body);
        this.handleMessage(msg);
      } catch {
        // 解析失败，跳过
      }
    }
  }

  private handleMessage(msg: any): void {
    // 响应
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      if (msg.error) reject(msg.error);
      else resolve(msg.result);
      return;
    }
    // 通知
    if (msg.method && this.notificationHandlers.has(msg.method)) {
      const handler = this.notificationHandlers.get(msg.method)!;
      handler(msg.params);
    }
  }

  /** 发送请求（带 id，等响应） */
  request(method: string, params: any): Promise<any> {
    const id = this.nextId++;
    const msg = { jsonrpc: '2.0', id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send(msg);
    });
  }

  /** 发送通知（无 id，不等响应） */
  notify(method: string, params: any): void {
    const msg = { jsonrpc: '2.0', method, params };
    this.send(msg);
  }

  private send(msg: any): void {
    const body = JSON.stringify(msg);
    const data = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    this.proc.stdin.write(data);
  }

  /** 注册通知处理器 */
  onNotification(method: string, handler: (params: any) => void): void {
    this.notificationHandlers.set(method, handler);
  }

  /** 关闭连接 */
  dispose(): Promise<void> {
    return new Promise((resolve) => {
      try {
        this.proc.stdin.end();
        this.proc.on('exit', () => resolve());
        // 5 秒超时强制 kill
        setTimeout(() => {
          try { this.proc.kill('SIGKILL'); } catch {}
          resolve();
        }, 5000);
      } catch {
        resolve();
      }
    });
  }
}

// ─── LSP 客户端 ──────────────────────────────────────────
export class LSPClient {
  private rpc: JSONRPCClient;
  private rootDir: string;
  private diagnosticsByFile = new Map<string, Diagnostic[]>();
  private initialized = false;

  private constructor(rpc: JSONRPCClient, rootDir: string) {
    this.rpc = rpc;
    this.rootDir = rootDir;

    // 监听诊断通知
    this.rpc.onNotification('textDocument/publishDiagnostics', (params: any) => {
      const uri = params.uri as string;
      const filePath = uriToPath(uri);
      const diags: Diagnostic[] = (params.diagnostics || []).map((d: any) => ({
        range: d.range,
        severity: severityToString(d.severity),
        message: d.message,
        source: d.source,
        code: d.code,
      }));
      this.diagnosticsByFile.set(filePath, diags);
    });
  }

  /** 创建并初始化客户端 */
  static async create(rootDir: string, serverCommand = 'typescript-language-server'): Promise<LSPClient> {
    const rpc = new JSONRPCClient(serverCommand, ['--stdio'], rootDir);

    const client = new LSPClient(rpc, rootDir);
    await client.initialize();
    return client;
  }

  /** LSP initialize */
  private async initialize(): Promise<void> {
    if (this.initialized) return;
    const result = await this.rpc.request('initialize', {
      processId: process.pid,
      rootUri: pathToUri(this.rootDir),
      capabilities: {
        textDocument: {
          synchronization: { didOpen: true, didChange: true, didClose: true },
          completion: { completionItem: { snippetSupport: false } },
          hover: {},
          definition: {},
          publishDiagnostics: {},
        },
      },
      workspace: {
        configuration: true,
      },
    });
    this.rpc.notify('initialized', {});
    this.initialized = true;
    return result;
  }

  /** 打开/同步文件 */
  async openFile(filePath: string): Promise<void> {
    if (!existsSync(filePath)) return;
    const content = await readFile(filePath, 'utf-8');
    this.rpc.notify('textDocument/didOpen', {
      textDocument: {
        uri: pathToUri(filePath),
        languageId: detectLanguageId(filePath),
        version: 1,
        text: content,
      },
    });
  }

  /** 获取诊断（异步等待 server 推送） */
  async getDiagnostics(filePath: string, waitMs = 500): Promise<Diagnostic[]> {
    await this.openFile(filePath);
    // 等待 server 推送诊断
    await new Promise((r) => setTimeout(r, waitMs));
    return this.diagnosticsByFile.get(filePath) ?? [];
  }

  /** 补全 */
  async getCompletions(filePath: string, position: Position): Promise<CompletionItem[]> {
    await this.openFile(filePath);
    const result = await this.rpc.request('textDocument/completion', {
      textDocument: { uri: pathToUri(filePath) },
      position,
    });
    if (!result) return [];
    return Array.isArray(result) ? result : (result.items ?? []);
  }

  /** 跳转定义 */
  async getDefinition(filePath: string, position: Position): Promise<Location[]> {
    await this.openFile(filePath);
    const result = await this.rpc.request('textDocument/definition', {
      textDocument: { uri: pathToUri(filePath) },
      position,
    });
    if (!result) return [];
    return Array.isArray(result) ? result : [result];
  }

  /** Hover 信息 */
  async getHover(filePath: string, position: Position): Promise<Hover | null> {
    await this.openFile(filePath);
    const result = await this.rpc.request('textDocument/hover', {
      textDocument: { uri: pathToUri(filePath) },
      position,
    });
    if (!result) return null;
    return {
      contents: typeof result.contents === 'string'
        ? result.contents
        : (result.contents.value ?? ''),
      range: result.range,
    };
  }

  /** 关闭 */
  async dispose(): Promise<void> {
    await this.rpc.dispose();
  }
}

// ─── 工具函数 ─────────────────────────────────────────────
function pathToUri(p: string): string {
  return `file://${p.replace(/\\/g, '/')}`;
}

function uriToPath(uri: string): string {
  return uri.replace(/^file:\/\//, '').replace(/\//g, sep());
}

function sep(): string {
  return process.platform === 'win32' ? '\\' : '/';
}

function severityToString(s: number): Diagnostic['severity'] {
  switch (s) {
    case 1: return 'error';
    case 2: return 'warning';
    case 3: return 'information';
    case 4: return 'hint';
    default: return 'information';
  }
}

function detectLanguageId(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'ts': return 'typescript';
    case 'tsx': return 'typescriptreact';
    case 'js': return 'javascript';
    case 'jsx': return 'javascriptreact';
    case 'json': return 'json';
    case 'md': return 'markdown';
    default: return 'plaintext';
  }
}

// ─── 单例 ─────────────────────────────────────────────────
let instance: LSPClient | null = null;
let initPromise: Promise<LSPClient | null> | null = null;

/** 获取全局 LSP 客户端（懒初始化） */
export async function getLSPClient(rootDir?: string): Promise<LSPClient | null> {
  if (instance) return instance;
  if (initPromise) return initPromise;

  const cwd = rootDir ?? process.cwd();
  initPromise = (async () => {
    try {
      instance = await LSPClient.create(cwd);
      return instance;
    } catch (e) {
      // typescript-language-server 可能没装
      initPromise = null;
      return null;
    }
  })();
  return initPromise;
}

/** 关闭 LSP 客户端（退出时调用） */
export async function disposeLSPClient(): Promise<void> {
  if (instance) {
    await instance.dispose();
    instance = null;
    initPromise = null;
  }
}
