// ════════════════════════════════════════════════════════════
// services/mcpService.ts — MCP 调用桥接
// ────────────────────────────────────────────────────────────
// 用户输入: @mcp <name> <指令>
// 解析后:
//   1. 从 mcp/_registry.json 查找该 mcp 配置
//   2. 用 child_process spawn 启动 mcp server (stdio)
//   3. 通过 JSON-RPC 调用 tools/call
//   4. 把结果作为 context 注入到用户消息
// ════════════════════════════════════════════════════════════
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';

export interface McpRegistryEntry {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface McpRegistry {
  version: number;
  mcps: McpRegistryEntry[];
}

function getDirname(): string {
  try { return dirname(fileURLToPath(import.meta.url)); }
  catch { return __dirname as string; }
}

function registryPath(): string {
  return join(getDirname(), '..', 'core', 'mcp', '_registry.json');
}

/** 加载 MCP 注册表 */
export function loadMcpRegistry(): McpRegistry {
  const p = registryPath();
  if (!existsSync(p)) return { version: 1, mcps: [] };
  try {
    return JSON.parse(readFileSync(p, 'utf-8'));
  } catch {
    return { version: 1, mcps: [] };
  }
}

/** 查找 MCP by id 或 name */
export function findMcp(idOrName: string): McpRegistryEntry | null {
  const reg = loadMcpRegistry();
  const lower = idOrName.toLowerCase();
  return reg.mcps.find(m =>
    m.id.toLowerCase() === lower ||
    m.name.toLowerCase() === lower
  ) ?? null;
}

/** 列出所有已安装 MCP */
export function listMcps(): McpRegistryEntry[] {
  return loadMcpRegistry().mcps;
}

/** 解析 @mcp 调用：返回 { name, instruction } 或 null */
export function parseMcpCall(text: string): { name: string; instruction: string } | null {
  // 匹配: @mcp <name> <任意指令>
  // 也匹配: @<name> <指令>  (简写)
  const m1 = text.match(/^@mcp\s+([a-zA-Z0-9_-]+)\s+(.+)/s);
  if (m1) return { name: m1[1], instruction: m1[2].trim() };
  const m2 = text.match(/^@([a-zA-Z0-9_-]+)\s+(.+)/s);
  if (m2) {
    // 排除其他 @ 提及（如 @user）
    const known = ['user', 'all', 'here', 'channel'];
    if (!known.includes(m2[1].toLowerCase())) {
      return { name: m2[1], instruction: m2[2].trim() };
    }
  }
  return null;
}

/**
 * 调用 MCP 工具
 * 简化实现：启动 mcp server 子进程，通过 stdio 发 JSON-RPC
 * 真实场景下应保持长连接，这里为简单起见每次调用启动一次
 */
export async function callMcp(
  mcp: McpRegistryEntry,
  instruction: string,
): Promise<{ ok: boolean; text: string; data?: any }> {
  return new Promise((resolve) => {
    let proc: ChildProcess;
    try {
      const env = { ...process.env, ...(mcp.env ?? {}) };
      proc = spawn(mcp.command, mcp.args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env,
        shell: process.platform === 'win32',
      });
    } catch (e: any) {
      resolve({ ok: false, text: `启动 MCP 失败: ${e?.message || e}` });
      return;
    }

    let buffer = '';
    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        try { proc.kill(); } catch {}
        resolve({ ok: false, text: 'MCP 调用超时 (30s)' });
      }
    }, 30_000);

    proc.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf-8');
      // 尝试解析 JSON-RPC 响应
      const lines = buffer.split('\n');
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 3 && msg.result && !resolved) {
            resolved = true;
            clearTimeout(timeout);
            try { proc.kill(); } catch {}
            // 提取工具结果
            const content = msg.result?.content;
            if (Array.isArray(content)) {
              const texts = content
                .filter((c: any) => c.type === 'text')
                .map((c: any) => c.text);
              resolve({
                ok: true,
                text: texts.join('\n') || '(无输出)',
                data: msg.result,
              });
            } else {
              resolve({ ok: true, text: JSON.stringify(msg.result, null, 2), data: msg.result });
            }
            return;
          }
        } catch {
          // 不是 JSON，跳过
        }
      }
    });

    proc.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ok: false, text: `MCP 进程错误: ${err.message}` });
      }
    });

    proc.on('exit', (code) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        if (code !== 0 && !buffer) {
          resolve({ ok: false, text: `MCP 进程退出 (code=${code})，无输出` });
        } else {
          resolve({ ok: true, text: buffer || '(无输出)' });
        }
      }
    });

    // 发送 JSON-RPC: initialize → tools/list → tools/call
    const initMsg = JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'fm-cli', version: '1.0.0' },
      },
    }) + '\n';

    const listMsg = JSON.stringify({
      jsonrpc: '2.0', id: 2, method: 'tools/list', params: {},
    }) + '\n';

    // 调用第一个工具（简化：用 instruction 作为参数）
    // 真实情况应根据 tools/list 的 schema 构造参数
    const callMsg = JSON.stringify({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: {
        name: 'execute',  // 通用名，mcp server 应支持
        arguments: { input: instruction, instruction },
      },
    }) + '\n';

    try {
      proc.stdin?.write(initMsg);
      proc.stdin?.write(listMsg);
      proc.stdin?.write(callMsg);
      proc.stdin?.end();
    } catch {}
  });
}

/**
 * 处理 @mcp 调用
 * 返回处理后的消息（含 MCP 结果上下文），或 null 表示不是 @mcp 调用
 */
export async function handleMcpCall(
  text: string,
): Promise<{ handled: boolean; message?: string; result?: string }> {
  const parsed = parseMcpCall(text);
  if (!parsed) return { handled: false };

  const mcp = findMcp(parsed.name);
  if (!mcp) {
    return {
      handled: true,
      message: `未找到 MCP: ${parsed.name}\n\n用 /mcpshop 安装，或 /mcpshop list 查看已安装`,
    };
  }

  const result = await callMcp(mcp, parsed.instruction);
  if (!result.ok) {
    return {
      handled: true,
      message: `MCP ${mcp.name} 调用失败: ${result.text}\n\n原始指令: ${parsed.instruction}`,
    };
  }

  // 把 MCP 结果作为上下文注入到用户消息
  const enriched = `${parsed.instruction}\n\n[MCP ${mcp.name} 返回结果]\n${result.text}`;
  return { handled: true, message: enriched, result: result.text };
}
