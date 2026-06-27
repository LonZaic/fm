// ════════════════════════════════════════════════════════════
// services/fileSuggestions.ts — @文件补全：扫描工作区文件
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code fileSuggestions.ts，简化版：
//   - 用 Node 的 fs 递归扫描（无 Rust 依赖）
//   - 用 .gitignore 过滤（轻量实现，不依赖 ignore 包）
//   - 缓存 + 5 分钟 LRU 刷新
//   - 支持模糊匹配（前缀 + 子串）
//
// 用法：
//   const items = await suggestFiles('src/comp', 20);
//   // → [{ path: 'src/components/Foo.tsx', label: 'Foo.tsx', dir: 'src/components' }]
// ════════════════════════════════════════════════════════════
import { readdir, stat, readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join, relative, dirname, basename, sep } from 'path';

export interface FileSuggestionItem {
  /** 完整相对路径（用于插入到输入框） */
  path: string;
  /** 文件名（用于显示主标签） */
  label: string;
  /** 所在目录（用于显示副标签） */
  dir: string;
  /** 是否目录 */
  isDirectory: boolean;
}

// ─── 缓存 ─────────────────────────────────────────────────
interface CacheEntry {
  items: FileSuggestionItem[];
  timestamp: number;
}

const CACHE_TTL_MS = 5 * 60_000;  // 5 分钟
const cache = new Map<string, CacheEntry>();

// ─── 默认忽略规则 ─────────────────────────────────────────
const DEFAULT_IGNORE = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'coverage',
  '.cache',
  '.turbo',
  '.vite',
  'out',
  'bin',
  '.DS_Store',
  'Thumbs.db',
  '. forgemeteor',
  '.forgemeteor',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  '*.log',
]);

const MAX_DEPTH = 8;
const MAX_FILES = 5000;  // 防止巨型项目爆内存

/** 解析 .gitignore 文件，返回需要忽略的模式集合（简化版，只支持简单模式） */
async function parseGitignore(dir: string): Promise<Set<string>> {
  const gitignorePath = join(dir, '.gitignore');
  if (!existsSync(gitignorePath)) return new Set();

  try {
    const content = await readFile(gitignorePath, 'utf-8');
    const patterns = new Set<string>();
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      patterns.add(trimmed);
    }
    return patterns;
  } catch {
    return new Set();
  }
}

/** 检查路径是否匹配忽略模式（简化：只支持目录名精确匹配和 *.ext 后缀匹配） */
function isIgnored(name: string, isDir: boolean, ignorePatterns: Set<string>): boolean {
  // 默认忽略
  if (DEFAULT_IGNORE.has(name)) return true;

  // .gitignore 模式
  for (const pattern of ignorePatterns) {
    // *.ext 后缀
    if (pattern.startsWith('*.')) {
      const ext = pattern.slice(1);
      if (name.endsWith(ext)) return true;
      continue;
    }
    // 精确目录/文件名
    if (pattern === name) return true;
    // 末尾 / 表示目录
    if (pattern.endsWith('/') && pattern.slice(0, -1) === name && isDir) return true;
  }
  return false;
}

/** 递归扫描目录 */
async function scanDir(
  root: string,
  dir: string,
  depth: number,
  ignorePatterns: Set<string>,
  results: FileSuggestionItem[],
  seen: Set<string>,
): Promise<void> {
  if (depth > MAX_DEPTH || results.length >= MAX_FILES) return;

  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }

  await Promise.all(entries.map(async (name) => {
    const fullPath = join(dir, name);
    if (seen.has(fullPath)) return;
    seen.add(fullPath);

    let s;
    try {
      s = await stat(fullPath);
    } catch {
      return;
    }

    const isDir = s.isDirectory();
    if (isIgnored(name, isDir, ignorePatterns)) return;

    const relPath = relative(root, fullPath).split(sep).join('/');
    results.push({
      path: relPath,
      label: name,
      dir: dirname(relPath) === '.' ? '' : dirname(relPath),
      isDirectory: isDir,
    });

    if (isDir) {
      await scanDir(root, fullPath, depth + 1, ignorePatterns, results, seen);
    }
  }));
}

/** 扫描整个工作区（带缓存） */
export async function scanWorkspace(rootDir: string, forceRefresh = false): Promise<FileSuggestionItem[]> {
  const now = Date.now();
  const cached = cache.get(rootDir);
  if (!forceRefresh && cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.items;
  }

  const ignorePatterns = await parseGitignore(rootDir);
  const items: FileSuggestionItem[] = [];
  await scanDir(rootDir, rootDir, 0, ignorePatterns, items, new Set());

  cache.set(rootDir, { items, timestamp: now });
  return items;
}

/** 模糊匹配：前缀优先，其次子串 */
export function matchFiles(
  query: string,
  items: FileSuggestionItem[],
  limit = 20,
): FileSuggestionItem[] {
  if (!query) {
    // 无查询：返回根目录的文件 + 部分顶层目录
    return items
      .filter((i) => !i.dir.includes('/'))
      .slice(0, limit);
  }

  const q = query.toLowerCase();
  const scored: Array<{ item: FileSuggestionItem; score: number }> = [];

  for (const item of items) {
    const p = item.path.toLowerCase();
    let score = 0;

    // 前缀匹配得分最高
    if (p.startsWith(q)) score = 100;
    // 文件名前缀
    else if (item.label.toLowerCase().startsWith(q)) score = 80;
    // 路径子串
    else if (p.includes(q)) score = 50;
    // 文件名子串
    else if (item.label.toLowerCase().includes(q)) score = 30;
    else continue;

    // 路径越短得分越高（接近根目录优先）
    score -= p.split('/').length;
    scored.push({ item, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}

/** 高层 API：扫描 + 匹配 */
export async function suggestFiles(
  rootDir: string,
  query: string,
  limit = 20,
): Promise<FileSuggestionItem[]> {
  const items = await scanWorkspace(rootDir);
  return matchFiles(query, items, limit);
}

/** 清缓存（/clear 或文件结构大变时） */
export function clearFileSuggestionCache(rootDir?: string): void {
  if (rootDir) {
    cache.delete(rootDir);
  } else {
    cache.clear();
  }
}
