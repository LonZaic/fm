// ════════════════════════════════════════════════════════════
// services/jamHouse.ts — Jam House 数据层
// ────────────────────────────────────────────────────────────
// Jam House 是 fm-cli 内的"虚拟 GitHub"。用户 /post 发布项目后，
// 底层派 N 个 AI agent 像人一样体验项目并留下评论；用户 /jam 浏览仓库，
// 挑选评论 /submit 让 AI 修；修完 /update 再让 agent 玩一遍。
//
// 存储结构（与全局记忆物理隔离，绝不污染普通对话）:
//   ~/.forgemeteor/jamhouse/
//     repos.json                仓库注册表（所有发布项目索引）
//     <repoKey>/
//       meta.json               项目元数据（名称/路径/大小/发布时间/更新时间）
//       memory.json             项目专属记忆文档（与全局记忆隔离）
//       comments.json           agent 评论列表
//       staging.json            待存区（用户挑选的评论 id）
//
// 记忆隔离关键（用户明确要求）:
//   - 每个仓库有独立 memory.json，只在 /submit 时按需加载
//   - 新对话/恢复历史对话时绝不自动加载 jam house 记忆
//   - 同对话内 submit 项目 A → 完成后 submit 项目 B：每次重载目标项目记忆，互不干扰
//   - 复用 project-paths.ts 的 projectKey 保证路径稳定唯一
// ════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { projectKey, looksLikeProject } from './project-paths.ts';
import type { MemoryDocument } from '../core/types.ts';
import { createEmptyMemoryDoc } from '../core/types.ts';

// ─── 路径常量 ──────────────────────────────────────────────
function jamDir(): string {
  return join(homedir(), '.forgemeteor', 'jamhouse');
}
function repoDir(repoKey: string): string {
  return join(jamDir(), repoKey);
}
function reposRegistryPath(): string {
  return join(jamDir(), 'repos.json');
}
function metaPath(repoKey: string): string {
  return join(repoDir(repoKey), 'meta.json');
}
function memoryPath(repoKey: string): string {
  return join(repoDir(repoKey), 'memory.json');
}
function commentsPath(repoKey: string): string {
  return join(repoDir(repoKey), 'comments.json');
}
function stagingPath(repoKey: string): string {
  return join(repoDir(repoKey), 'staging.json');
}

// ─── 类型 ──────────────────────────────────────────────────
export type CommentSeverity = 'bug' | 'ux' | 'feature' | 'opinion' | 'complaint' | 'doc' | 'perf';

export interface JamComment {
  id: string;
  agentName: string;       // AI 自取的有趣名字（中英文混合，字体偏小）
  persona: string;         // persona 类型（bug_scanner / user_simulator 等）
  content: string;         // 评论内容
  fileRef?: string;        // 引用的文件:行号
  severity: CommentSeverity;
  createdAt: number;
}

export interface JamRepo {
  repoKey: string;         // 项目路径 hash（来自 project-paths.ts）
  name: string;            // 用户自取的项目名
  projectPath: string;     // 项目绝对路径（用于 /submit 时定位代码）
  fileCount: number;       // 项目文件数（决定派多少 agent）
  postedAt: number;        // 发布时间
  updatedAt: number;       // 最近一次 /update 时间
  commentCount: number;    // 评论数（冗余字段，列表显示用，避免读 comments.json）
}

export interface JamRepoMeta extends JamRepo {
  // meta.json 多存一些调度信息
  lastAgentCount: number;  // 上次派了多少 agent
}

// ─── 工具函数 ──────────────────────────────────────────────
function ensureDir(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

function readJson<T>(p: string, fallback: T): T {
  if (!existsSync(p)) return fallback;
  try {
    return JSON.parse(readFileSync(p, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(p: string, data: unknown): void {
  ensureDir(join(p, '..'));
  writeFileSync(p, JSON.stringify(data, null, 2), 'utf-8');
}

/** 生成评论 id */
function commentId(): string {
  return `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// ─── 仓库注册表 ────────────────────────────────────────────
interface ReposRegistry {
  version: number;
  repos: JamRepo[];       // 按 updatedAt 倒序
}

function loadRegistry(): ReposRegistry {
  return readJson<ReposRegistry>(reposRegistryPath(), { version: 1, repos: [] });
}

function saveRegistry(reg: ReposRegistry): void {
  // 按 updatedAt 倒序，最近更新的在最前
  reg.repos.sort((a, b) => b.updatedAt - a.updatedAt);
  writeJson(reposRegistryPath(), reg);
}

/** 列出所有仓库（列表页用，按最近更新倒序） */
export function listRepos(): JamRepo[] {
  return loadRegistry().repos;
}

/** 按关键词搜索仓库名（模糊匹配，大小写不敏感） */
export function searchRepos(query: string): JamRepo[] {
  if (!query.trim()) return listRepos();
  const q = query.toLowerCase();
  return listRepos().filter(r => r.name.toLowerCase().includes(q));
}

/** 按 repoKey 查仓库 */
export function getRepo(repoKey: string): JamRepo | null {
  return loadRegistry().repos.find(r => r.repoKey === repoKey) ?? null;
}

/** 按项目名查仓库（同名只取第一个） */
export function getRepoByName(name: string): JamRepo | null {
  const q = name.trim().toLowerCase();
  return loadRegistry().repos.find(r => r.name.toLowerCase() === q) ?? null;
}

// ─── 评论 CRUD ─────────────────────────────────────────────
/** 读取仓库的所有评论 */
export function listComments(repoKey: string): JamComment[] {
  return readJson<JamComment[]>(commentsPath(repoKey), []);
}

/** 追加评论（agent 生成后调用） */
export function appendComments(repoKey: string, comments: JamComment[]): void {
  const all = listComments(repoKey);
  all.push(...comments);
  writeJson(commentsPath(repoKey), all);
  // 同步更新注册表的 commentCount
  const reg = loadRegistry();
  const r = reg.repos.find(x => x.repoKey === repoKey);
  if (r) {
    r.commentCount = all.length;
    saveRegistry(reg);
  }
}

/** 替换全部评论（/update 时先清空再追加用） */
export function replaceComments(repoKey: string, comments: JamComment[]): void {
  writeJson(commentsPath(repoKey), comments);
  const reg = loadRegistry();
  const r = reg.repos.find(x => x.repoKey === repoKey);
  if (r) {
    r.commentCount = comments.length;
    saveRegistry(reg);
  }
}

/** 删除单条评论 */
export function deleteComment(repoKey: string, commentId: string): boolean {
  const all = listComments(repoKey);
  const idx = all.findIndex(c => c.id === commentId);
  if (idx < 0) return false;
  all.splice(idx, 1);
  writeJson(commentsPath(repoKey), all);
  // 同步 commentCount + 从待存区移除
  const reg = loadRegistry();
  const r = reg.repos.find(x => x.repoKey === repoKey);
  if (r) {
    r.commentCount = all.length;
    saveRegistry(reg);
  }
  const staging = readJson<string[]>(stagingPath(repoKey), []);
  if (staging.includes(commentId)) {
    writeJson(stagingPath(repoKey), staging.filter(id => id !== commentId));
  }
  return true;
}

// ─── 待存区（staging）──────────────────────────────────────
/** 读取待存区评论 id 列表 */
export function getStaging(repoKey: string): string[] {
  return readJson<string[]>(stagingPath(repoKey), []);
}

/** 把评论加入待存区（已存在则忽略） */
export function addToStaging(repoKey: string, commentId: string): void {
  const staging = getStaging(repoKey);
  if (!staging.includes(commentId)) {
    staging.push(commentId);
    writeJson(stagingPath(repoKey), staging);
  }
}

/** 从待存区移除 */
export function removeFromStaging(repoKey: string, commentId: string): void {
  const staging = getStaging(repoKey).filter(id => id !== commentId);
  writeJson(stagingPath(repoKey), staging);
}

/** 清空待存区（submit 后调用） */
export function clearStaging(repoKey: string): void {
  writeJson(stagingPath(repoKey), []);
}

/** 取待存区里的完整评论（按 staging 顺序） */
export function getStagedComments(repoKey: string): JamComment[] {
  const ids = getStaging(repoKey);
  const all = listComments(repoKey);
  const byId = new Map(all.map(c => [c.id, c]));
  return ids.map(id => byId.get(id)).filter((c): c is JamComment => !!c);
}

// ─── 仓库发布/删除/重命名 ──────────────────────────────────
/** 统计项目文件数（决定派多少 agent） */
export function countProjectFiles(projectPath: string): number {
  try {
    // 粗略统计：列顶层 + 常见源码目录。避免递归太深卡住。
    const ignore = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'target', '__pycache__', '.venv', 'venv']);
    let count = 0;
    const walk = (dir: string, depth: number) => {
      if (depth > 4) return;  // 限深防卡
      let entries: string[];
      try { entries = readdirSync(dir); } catch { return; }
      for (const name of entries) {
        if (ignore.has(name)) continue;
        const full = join(dir, name);
        let st;
        try { st = statSync(full); } catch { continue; }
        if (st.isDirectory()) walk(full, depth + 1);
        else count++;
      }
    };
    walk(projectPath, 0);
    return count;
  } catch {
    return 0;
  }
}

export interface PublishResult {
  ok: boolean;
  repoKey?: string;
  error?: string;
}

/**
 * 发布项目到 Jam House
 * @param name 用户自取的项目名
 * @param projectPath 项目绝对路径
 * @returns 发布结果（含 repoKey 或错误原因）
 */
export function publishRepo(name: string, projectPath: string): PublishResult {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: '项目名不能为空' };
  if (!looksLikeProject(projectPath)) {
    return { ok: false, error: `路径不是项目目录: ${projectPath}（需含 .git/package.json 等标记）` };
  }

  const key = projectKey(projectPath);
  const reg = loadRegistry();

  // 同 repoKey 已存在 → 拒绝（让用户 /update 或先删）
  if (reg.repos.some(r => r.repoKey === key)) {
    return { ok: false, error: `该项目已发布过，用 /update ${trimmed} 刷新，或先 /jam 删除再发布` };
  }

  const fileCount = countProjectFiles(projectPath);
  const now = Date.now();
  const repo: JamRepo = {
    repoKey: key,
    name: trimmed,
    projectPath,
    fileCount,
    postedAt: now,
    updatedAt: now,
    commentCount: 0,
  };

  ensureDir(repoDir(key));
  const meta: JamRepoMeta = { ...repo, lastAgentCount: 0 };
  writeJson(metaPath(key), meta);
  writeJson(commentsPath(key), []);
  writeJson(stagingPath(key), []);
  // 初始化项目专属记忆文档（空）
  writeJson(memoryPath(key), createEmptyMemoryDoc());

  reg.repos.push(repo);
  saveRegistry(reg);
  return { ok: true, repoKey: key };
}

/** 删除仓库（连同所有评论/记忆/待存区） */
export function deleteRepo(repoKey: string): boolean {
  const reg = loadRegistry();
  const idx = reg.repos.findIndex(r => r.repoKey === repoKey);
  if (idx < 0) return false;
  reg.repos.splice(idx, 1);
  saveRegistry(reg);
  try { rmSync(repoDir(repoKey), { recursive: true, force: true }); } catch {}
  return true;
}

/** 重命名仓库（只改 name，不动 repoKey 保持路径稳定） */
export function renameRepo(repoKey: string, newName: string): boolean {
  const trimmed = newName.trim();
  if (!trimmed) return false;
  const reg = loadRegistry();
  const r = reg.repos.find(x => x.repoKey === repoKey);
  if (!r) return false;
  r.name = trimmed;
  r.updatedAt = Date.now();
  saveRegistry(reg);
  // 同步 meta.json
  const meta = readJson<JamRepoMeta>(metaPath(repoKey), { ...r, lastAgentCount: 0 });
  meta.name = trimmed;
  meta.updatedAt = r.updatedAt;
  writeJson(metaPath(repoKey), meta);
  return true;
}

/** 更新仓库的 updatedAt + fileCount + lastAgentCount（/update 后调用） */
export function touchRepo(repoKey: string, agentCount: number): void {
  const reg = loadRegistry();
  const r = reg.repos.find(x => x.repoKey === repoKey);
  if (!r) return;
  r.updatedAt = Date.now();
  r.fileCount = countProjectFiles(r.projectPath);
  r.updatedAt = Date.now();
  saveRegistry(reg);
  const meta = readJson<JamRepoMeta>(metaPath(repoKey), { ...r, lastAgentCount: 0 });
  meta.updatedAt = r.updatedAt;
  meta.fileCount = r.fileCount;
  meta.lastAgentCount = agentCount;
  writeJson(metaPath(repoKey), meta);
}

// ─── 项目专属记忆（记忆隔离核心）──────────────────────────
/**
 * 加载仓库的项目专属记忆文档
 * 关键: 只在 /submit 处理该仓库评论时调用，绝不自动加载。
 * 这保证了"新对话/恢复历史对话不会注入离谱的其他记忆"。
 */
export function loadRepoMemory(repoKey: string): MemoryDocument {
  return readJson<MemoryDocument>(memoryPath(repoKey), createEmptyMemoryDoc());
}

/** 保存仓库的项目专属记忆文档（AI 修完评论后回写） */
export function saveRepoMemory(repoKey: string, doc: MemoryDocument): void {
  doc.updatedAt = Date.now();
  writeJson(memoryPath(repoKey), doc);
}

/**
 * 为 /submit 构造工作上下文
 * 返回: 该仓库的 memoryDoc + projectPath + 待处理评论
 * 如果有待存区 → 只处理待存区；否则处理全部评论。
 */
export interface SubmitContext {
  repoKey: string;
  repoName: string;
  projectPath: string;
  memoryDoc: MemoryDocument;
  comments: JamComment[];   // 待处理的评论（已去重）
}

export function buildSubmitContext(repoKey: string): SubmitContext | { error: string } {
  const repo = getRepo(repoKey);
  if (!repo) return { error: `未找到仓库（repoKey=${repoKey}），用 /jam 查看` };

  const staged = getStagedComments(repoKey);
  const comments = staged.length > 0 ? staged : listComments(repoKey);
  if (comments.length === 0) {
    return { error: `「${repo.name}」暂无评论，先 /update ${repo.name} 让 agent 玩一遍` };
  }

  return {
    repoKey,
    repoName: repo.name,
    projectPath: repo.projectPath,
    memoryDoc: loadRepoMemory(repoKey),
    comments,
  };
}

/** /submit 处理完成后：清待存区 + 刷新 updatedAt */
export function finalizeSubmit(repoKey: string): void {
  clearStaging(repoKey);
  const reg = loadRegistry();
  const r = reg.repos.find(x => x.repoKey === repoKey);
  if (r) {
    r.updatedAt = Date.now();
    saveRegistry(reg);
  }
}

/** 生成评论 id（供 jamHouseAgents.ts 使用） */
export function newCommentId(): string {
  return commentId();
}
