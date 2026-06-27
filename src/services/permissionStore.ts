// ════════════════════════════════════════════════════════════
// services/permissionStore.ts — 权限决策持久化
// ════════════════════════════════════════════════════════════
// 用户选"永久允许"后，下次同类工具调用自动放行，不再弹卡片问。
// 持久化到 ~/.fm/permissions.json，跨会话生效（对标 OpenCode 的 always allow）。
//
// 存储格式：
//   { "tools": ["bash","file_write"], "updatedAt": "2026-06-25" }
//
// 范围：全局（~/.fm/），所有项目共享。
//   若要项目级，可扩展为按 cwd 分组——当前先做全局，简单实用。
// ════════════════════════════════════════════════════════════
import { homedir } from 'os';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

const PERM_FILE = join(homedir(), '.fm', 'permissions.json');

interface PermFile {
  tools: string[];
  updatedAt: string;
}

/** 内存缓存（启动时加载，避免每次查文件 I/O）*/
let cache: Set<string> | null = null;

/** 加载权限（首次调用时读文件，之后用内存缓存）*/
function load(): Set<string> {
  if (cache) return cache;
  try {
    if (!existsSync(PERM_FILE)) {
      cache = new Set();
      return cache;
    }
    const raw = readFileSync(PERM_FILE, 'utf8');
    const data = JSON.parse(raw) as PermFile;
    cache = new Set(Array.isArray(data.tools) ? data.tools : []);
    return cache;
  } catch {
    // 文件损坏/JSON 错误 → 重置为空，不阻塞启动
    cache = new Set();
    return cache;
  }
}

/** 持久化到磁盘 */
function persist(set: Set<string>): void {
  try {
    mkdirSync(dirname(PERM_FILE), { recursive: true });
    const data: PermFile = {
      tools: Array.from(set),
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(PERM_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // 写入失败不阻塞（只读权限也该能用）
  }
}

/** 检查某工具是否已被永久允许 */
export function isAlwaysAllowed(toolName: string): boolean {
  return load().has(toolName);
}

/** 记录"永久允许"某工具，并立即持久化 */
export function grantAlwaysAllow(toolName: string): void {
  const set = load();
  if (set.has(toolName)) return;
  set.add(toolName);
  persist(set);
}

/** 撤销某工具的永久允许（用于 /revoke 命令或 UI）*/
export function revokeAlwaysAllow(toolName: string): void {
  const set = load();
  if (!set.has(toolName)) return;
  set.delete(toolName);
  persist(set);
}

/** 列出所有被永久允许的工具（用于 /permissions 命令查看）*/
export function listAlwaysAllowed(): string[] {
  return Array.from(load()).sort();
}
