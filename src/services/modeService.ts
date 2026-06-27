// ════════════════════════════════════════════════════════════
// services/modeService.ts — main/branch/worktree/thread 多模式
// ────────────────────────────────────────────────────────────
// 解决问题: AI 越开发越幻觉 + 多进程打架
//
// 四种模式:
//   main   — 主线代码（样板间，受保护，警告直接改）
//   branch — 任务分支（独立施工线）
//   worktree — 独立工位（git worktree 文件系统隔离）
//   thread — 聊天窗口（独立 AI 上下文，干净消息历史）
//
// 用法:
//   /mode                    查看当前模式
//   /mode main               切到主线模式
//   /mode branch <name>      创建任务分支
//   /mode worktree <name>    创建隔离 worktree
//   /mode thread <name>      新建干净聊天上下文
//   /mode list               列出所有 branch/worktree/thread
//   /mode switch <name>      切换到某个 branch/worktree/thread
//   /mode merge <name>       合并 branch 回 main
//   /mode close <name>       关闭某个 thread/branch
// ════════════════════════════════════════════════════════════
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import type { Message, HandoffPackage } from '../core/types.js';
import { compressMessages } from '../core/agent/relay.js';

// ─── 类型 ──────────────────────────────────────────────────
export type ModeKind = 'main' | 'branch' | 'worktree' | 'thread';

export interface Thread {
  id: string;
  name: string;
  messages: Message[];
  plan?: any;
  memoryDoc?: any;
  createdAt: number;
  updatedAt: number;
  parentThread?: string;  // 父 thread（用于回溯）
  branch?: string;        // 关联的 git 分支
  worktreePath?: string;  // 关联的 worktree 路径
}

export interface ModeState {
  current: ModeKind;
  currentThreadId: string;
  threads: Map<string, Thread>;
  mainBranch: string;       // 主分支名
  protectedBranches: string[]; // 受保护分支
}

// ─── 持久化路径 ────────────────────────────────────────────
function modeDir(): string {
  return join(homedir(), '.fm-cli', 'modes');
}
function statePath(): string {
  return join(modeDir(), 'state.json');
}
function threadsDir(): string {
  return join(modeDir(), 'threads');
}
function threadPath(id: string): string {
  return join(threadsDir(), `${id}.json`);
}

function ensureDir(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

// ─── 全局状态 ──────────────────────────────────────────────
let modeState: ModeState = {
  current: 'main',
  currentThreadId: 'main',
  threads: new Map(),
  mainBranch: 'main',
  protectedBranches: ['main', 'master'],
};

const modeListeners = new Set<(s: ModeState) => void>();

export function onModeChange(fn: (s: ModeState) => void): () => void {
  modeListeners.add(fn);
  return () => modeListeners.delete(fn);
}

function notifyModeChange(): void {
  for (const fn of modeListeners) {
    try { fn(modeState); } catch {}
  }
  process.emit('fm:mode-change' as any, {
    current: modeState.current,
    threadId: modeState.currentThreadId,
  });
}

// ─── 初始化 ────────────────────────────────────────────────
export function initMode(): void {
  ensureDir(modeDir());
  ensureDir(threadsDir());

  // 加载状态
  try {
    if (existsSync(statePath())) {
      const raw = JSON.parse(readFileSync(statePath(), 'utf-8'));
      modeState = {
        ...modeState,
        ...raw,
        threads: new Map(),  // threads 单独加载
      };
    }
  } catch {}

  // 确保 main thread 存在
  if (!modeState.threads.has('main')) {
    const mainThread: Thread = {
      id: 'main',
      name: 'main',
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    modeState.threads.set('main', mainThread);
    saveThread(mainThread);
  } else {
    // 从磁盘加载所有 thread
    loadAllThreads();
  }

  // 检测当前 git 分支
  try {
    const branch = execSync('git branch --show-current', {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    if (branch) {
      modeState.mainBranch = modeState.protectedBranches.includes(branch) ? branch : modeState.mainBranch;
    }
  } catch {}

  saveState();
}

function saveState(): void {
  ensureDir(modeDir());
  const serializable = {
    ...modeState,
    threads: Array.from(modeState.threads.entries()).map(([id, t]) => ({
      id,
      name: t.name,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      parentThread: t.parentThread,
      branch: t.branch,
      worktreePath: t.worktreePath,
      // 不存 messages（太大了），单独存
    })),
  };
  writeFileSync(statePath(), JSON.stringify(serializable, null, 2), 'utf-8');
}

function saveThread(t: Thread): void {
  ensureDir(threadsDir());
  // 只存 messages/plan/memoryDoc，元信息存 state
  const payload = {
    id: t.id,
    messages: t.messages,
    plan: t.plan,
    memoryDoc: t.memoryDoc,
  };
  writeFileSync(threadPath(t.id), JSON.stringify(payload, null, 2), 'utf-8');
}

function loadThread(id: string): Thread | null {
  try {
    const p = threadPath(id);
    if (!existsSync(p)) return null;
    const data = JSON.parse(readFileSync(p, 'utf-8'));
    return {
      id: data.id,
      name: id,
      messages: data.messages || [],
      plan: data.plan,
      memoryDoc: data.memoryDoc,
      createdAt: 0,
      updatedAt: 0,
    };
  } catch { return null; }
}

function loadAllThreads(): void {
  // state 里记录的 thread 元信息 → 加载 messages
  for (const [id, t] of modeState.threads.entries()) {
    const loaded = loadThread(id);
    if (loaded) {
      t.messages = loaded.messages;
      t.plan = loaded.plan;
      t.memoryDoc = loaded.memoryDoc;
    }
  }
}

// ─── 查询 ──────────────────────────────────────────────────
export function getCurrentMode(): ModeKind {
  return modeState.current;
}

export function getCurrentThread(): Thread {
  return modeState.threads.get(modeState.currentThreadId)!;
}

export function getThread(id: string): Thread | null {
  return modeState.threads.get(id) ?? null;
}

export function listThreads(): Thread[] {
  return Array.from(modeState.threads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function isProtectedBranch(branch: string): boolean {
  return modeState.protectedBranches.includes(branch);
}

// ─── 切换模式 ──────────────────────────────────────────────
export function switchMode(kind: ModeKind, threadId?: string): boolean {
  modeState.current = kind;
  if (threadId && modeState.threads.has(threadId)) {
    modeState.currentThreadId = threadId;
  }
  saveState();
  notifyModeChange();
  return true;
}

// ─── Thread 管理 ──────────────────────────────────────────
export function createThread(
  name: string,
  parentThread?: string,
  branch?: string,
  worktreePath?: string,
): Thread {
  const id = `t-${name.replace(/[^a-zA-Z0-9_-]/g, '-')}-${Date.now().toString(36)}`;
  const thread: Thread = {
    id,
    name,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    parentThread,
    branch,
    worktreePath,
  };
  modeState.threads.set(id, thread);
  saveThread(thread);
  saveState();
  return thread;
}

export function switchThread(id: string): boolean {
  if (!modeState.threads.has(id)) return false;
  modeState.currentThreadId = id;
  modeState.current = modeState.threads.get(id)!.branch ? 'branch' : 'thread';
  saveState();
  notifyModeChange();
  return true;
}

export function closeThread(id: string): boolean {
  if (id === 'main') return false; // main 不能关
  const t = modeState.threads.get(id);
  if (!t) return false;
  modeState.threads.delete(id);
  saveState();
  // 切回 main
  if (modeState.currentThreadId === id) {
    modeState.currentThreadId = 'main';
    modeState.current = 'main';
    notifyModeChange();
  }
  return true;
}

// ─── Branch 管理（git 分支） ───────────────────────────────
export function createBranch(name: string, base?: string): { ok: boolean; message: string } {
  try {
    const baseBranch = base || modeState.mainBranch;
    execSync(`git checkout -b ${name} ${baseBranch}`, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // 创建对应的 thread
    const thread = createThread(name, 'main', name);
    modeState.currentThreadId = thread.id;
    modeState.current = 'branch';
    saveState();
    notifyModeChange();
    return { ok: true, message: `分支 ${name} 已创建（基于 ${baseBranch}），thread 已切换` };
  } catch (e: any) {
    return { ok: false, message: e?.stderr || e?.message || '创建分支失败' };
  }
}

export function switchBranch(name: string): { ok: boolean; message: string } {
  try {
    execSync(`git checkout ${name}`, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // 找到对应 thread
    let thread = Array.from(modeState.threads.values()).find(t => t.branch === name);
    if (!thread) {
      thread = createThread(name, 'main', name);
    }
    modeState.currentThreadId = thread.id;
    modeState.current = 'branch';
    saveState();
    notifyModeChange();
    return { ok: true, message: `已切换到分支 ${name}` };
  } catch (e: any) {
    return { ok: false, message: e?.stderr || e?.message || '切换分支失败' };
  }
}

export function mergeBranch(name: string, to?: string): { ok: boolean; message: string } {
  try {
    const target = to || modeState.mainBranch;
    execSync(`git checkout ${target} && git merge ${name}`, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { ok: true, message: `分支 ${name} 已合并到 ${target}` };
  } catch (e: any) {
    return { ok: false, message: e?.stderr || e?.message || '合并失败（可能有冲突）' };
  }
}

// ─── Worktree 管理 ────────────────────────────────────────
export function createWorktree(
  name: string,
  base?: string,
): { ok: boolean; message: string; path?: string } {
  try {
    const baseBranch = base || modeState.mainBranch;
    const wtPath = `../${basename(process.cwd())}-${name.replace(/\//g, '-')}`;
    execSync(`git worktree add -b ${name} ${wtPath} ${baseBranch}`, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const absPath = resolve(process.cwd(), wtPath);
    // 创建对应 thread，关联 worktree 路径
    const thread = createThread(name, 'main', name, absPath);
    modeState.currentThreadId = thread.id;
    modeState.current = 'worktree';
    saveState();
    notifyModeChange();
    return { ok: true, message: `worktree 已创建: ${wtPath}`, path: absPath };
  } catch (e: any) {
    return { ok: false, message: e?.stderr || e?.message || '创建 worktree 失败' };
  }
}

export function listWorktrees(): { path: string; branch: string; head: string }[] {
  try {
    const out = execSync('git worktree list --porcelain', {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const worktrees: { path: string; branch: string; head: string }[] = [];
    let current: any = {};
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current.path) worktrees.push(current);
        current = { path: line.slice(9), branch: '', head: '' };
      } else if (line.startsWith('HEAD ')) {
        current.head = line.slice(5);
      } else if (line.startsWith('branch ')) {
        current.branch = line.slice(7).replace('refs/heads/', '');
      }
    }
    if (current.path) worktrees.push(current);
    return worktrees;
  } catch {
    return [];
  }
}

// ─── Thread 消息持久化 ─────────────────────────────────────
// 持久化大小限制：单 thread 文件超过 1MB 时自动压缩历史消息
const MAX_THREAD_BYTES = 1024 * 1024;  // 1MB

function getThreadBytes(t: Thread): number {
  try {
    return JSON.stringify({
      id: t.id,
      messages: t.messages,
      plan: t.plan,
      memoryDoc: t.memoryDoc,
    }).length;
  } catch {
    return 0;
  }
}

export function saveThreadMessages(messages: Message[], plan?: any, memoryDoc?: any): void {
  const t = getCurrentThread();
  t.messages = messages;
  t.plan = plan;
  t.memoryDoc = memoryDoc;
  t.updatedAt = Date.now();

  // ⚡ 大小限制 + 自动压缩：超过 1MB 时压缩历史消息
  let savedMessages = messages;
  let compressed = false;
  if (getThreadBytes(t) > MAX_THREAD_BYTES) {
    // 复用 relay 的 compressMessages（保留 system + 最近30条，更早的压缩成摘要）
    const compressedData = compressMessages(messages, 40000);
    // compressMessages 返回的是简化结构，需要转回 Message 格式
    savedMessages = compressedData.map(m => ({
      role: m.role as Message['role'],
      content: m.content,
    })) as Message[];
    t.messages = savedMessages;
    compressed = true;
  }

  saveThread(t);

  if (compressed) {
    // 通知用户压缩发生
    process.emit('fm:notification' as any, {
      title: 'Thread 已自动压缩',
      body: `${t.name}: 历史 >1MB，已压缩 ${messages.length} → ${savedMessages.length} 条`,
    });
  }
}

// ─── 获取当前 thread 的消息（用于切换时恢复） ──────────────
export function loadThreadMessages(): { messages: Message[]; plan?: any; memoryDoc?: any } {
  const t = getCurrentThread();
  return {
    messages: t.messages || [],
    plan: t.plan,
    memoryDoc: t.memoryDoc,
  };
}

// ─── 保护检查：在 main 模式下直接改代码 → 警告 ─────────────
export function checkMainProtection(filePath?: string): { warn: boolean; message?: string } {
  if (modeState.current !== 'main') return { warn: false };
  if (modeState.protectedBranches.includes(getCurrentGitBranch())) {
    return {
      warn: true,
      message: `⚠️ 当前在主线模式 (${modeState.mainBranch})，直接改代码有风险。\n建议: /mode branch <name> 创建任务分支，或 /mode worktree <name> 创建隔离工位。`,
    };
  }
  return { warn: false };
}

export function getCurrentGitBranch(): string {
  try {
    return execSync('git branch --show-current', {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch { return ''; }
}
