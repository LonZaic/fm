// ════════════════════════════════════════════════════════════
// services/chunkStore.ts — Chunks 库：可复用的代码逻辑/样式片段
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "用户在做一个项目里实现一个非常好的功能或外观样式，
//    让 AI 把这个功能的代码逻辑整理成 chunks，存进 chunk 库，
//    下次对话前把相关逻辑和样式给 AI，AI 直接复用"
//
// 设计：
//   - 每轮 AI 结束后，自动总结"本轮做了什么"→ 编号 1-1, 1-2...
//   - 用户输入 /chunk 1-1 把该项整理入库（AI 生成代码片段 + 描述）
//   - chunks 库分类：style(样式) / logic(逻辑) / perf(性能) / arch(架构) / tool(工具)
//   - AI 语义化自动分类（基于关键词匹配）
//   - 持久化到 ~/.fm/chunks.json
//   - 对话前自动匹配相关 chunks 注入 system prompt
//
// 文件拆分：
//   - chunkStore.ts（本文件）：数据层，CRUD + 持久化 + 匹配
//   - chunkSummary.ts：每轮总结生成（调用 AI）
//   - commands/chunk.ts：/chunk 命令入口
//   - tui/cards/ChunkSummaryCard.tsx：总结卡片渲染
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FM_DIR = join(homedir(), '.fm');
const CHUNKS_FILE = join(FM_DIR, 'chunks.json');

// ─── 类型 ────────────────────────────────────────────────────

export type ChunkCategory = 'style' | 'logic' | 'perf' | 'arch' | 'tool' | 'other';

export interface Chunk {
  /** 唯一 ID：来源轮次-序号，如 1-1, 2-3 */
  id: string;
  /** 人类可读名称，如"主页输出框样式" */
  name: string;
  /** 分类（AI 语义化自动判定） */
  category: ChunkCategory;
  /** 简短描述：这个 chunk 解决什么问题 */
  description: string;
  /** 实际代码/配置片段 */
  code: string;
  /** 关键词（用于匹配相关度） */
  keywords: string[];
  /** 技术栈标签，如 ['react', 'ink'] */
  techStack: string[];
  /** 创建时间 */
  createdAt: number;
  /** 来源轮次 */
  fromRound: number;
}

export interface RoundSummaryItem {
  /** 编号，如 1-1 */
  id: string;
  /** 名称，如"主页输出框样式" */
  name: string;
  /** 描述（淡淡绿显示） */
  description: string;
  /** AI 建议的分类 */
  category: ChunkCategory;
  /** 是否已入库 */
  saved: boolean;
}

export interface RoundSummary {
  /** 第几轮 */
  round: number;
  /** 本轮总结项 */
  items: RoundSummaryItem[];
  /** 生成时间 */
  createdAt: number;
}

// ─── 分类映射（关键词 → 分类，AI 语义化判定的规则版）────────
const CATEGORY_KEYWORDS: Record<ChunkCategory, string[]> = {
  style: ['样式', '颜色', '主题', '布局', 'css', 'style', '外观', '排版', '字体', '边框', '圆角', '阴影', '动画', '渐变'],
  logic: ['逻辑', '算法', '状态', '流程', '函数', 'logic', 'state', '处理', '计算', '判断', '分支', '循环', '递归'],
  perf: ['性能', '优化', '缓存', 'perf', 'optimize', 'cache', '速度', '内存', '懒加载', '防抖', '节流', '虚拟'],
  arch: ['架构', '模块', '分层', 'arch', 'module', '结构', '组件', '接口', '抽象', '解耦', '依赖'],
  tool: ['工具', '脚本', '命令', 'tool', 'script', 'cli', '自动化', '构建', '部署'],
  other: [],
};

/** 根据名称+描述自动判定分类 */
export function classifyChunk(name: string, description: string): ChunkCategory {
  const text = `${name} ${description}`.toLowerCase();
  let best: ChunkCategory = 'other';
  let bestScore = 0;
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    const score = keywords.filter(k => text.includes(k.toLowerCase())).length;
    if (score > bestScore) {
      bestScore = score;
      best = cat as ChunkCategory;
    }
  }
  return best;
}

export const CATEGORY_LABELS: Record<ChunkCategory, string> = {
  style: '样式',
  logic: '逻辑',
  perf: '性能',
  arch: '架构',
  tool: '工具',
  other: '其他',
};

export const CATEGORY_COLORS: Record<ChunkCategory, string> = {
  style: '#7ec8a0',   // 淡淡绿（墨绿系）
  logic: '#5fa888',   // 中绿
  perf: '#9fd6b3',    // 浅绿
  arch: '#4a8f6e',    // 深绿
  tool: '#6db99a',    // 草绿
  other: '#8b949e',   // 中灰
};

// ─── 持久化 ──────────────────────────────────────────────────

let chunksCache: Chunk[] | null = null;
let pendingSummary: RoundSummary | null = null;

function loadChunks(): Chunk[] {
  if (chunksCache) return chunksCache;
  try {
    if (existsSync(CHUNKS_FILE)) {
      const raw = readFileSync(CHUNKS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        chunksCache = parsed;
        return parsed;
      }
    }
  } catch {
    /* 损坏文件忽略 */
  }
  chunksCache = [];
  return chunksCache;
}

function saveChunks(chunks: Chunk[]): void {
  try {
    if (!existsSync(FM_DIR)) mkdirSync(FM_DIR, { recursive: true });
    writeFileSync(CHUNKS_FILE, JSON.stringify(chunks, null, 2), 'utf-8');
    chunksCache = chunks;
  } catch {
    /* 持久化失败不影响主流程 */
  }
}

// ─── 公共 API ────────────────────────────────────────────────

/** 列出所有 chunks（可按分类过滤） */
export function listChunks(category?: ChunkCategory): Chunk[] {
  const all = loadChunks();
  return category ? all.filter(c => c.category === category) : all;
}

/** 按 ID 查找 */
export function findChunk(id: string): Chunk | undefined {
  return loadChunks().find(c => c.id === id);
}

/** 删除 chunk */
export function deleteChunk(id: string): boolean {
  const chunks = loadChunks();
  const idx = chunks.findIndex(c => c.id === id);
  if (idx === -1) return false;
  chunks.splice(idx, 1);
  saveChunks(chunks);
  return true;
}

/** 新增 chunk（自动分类） */
export function addChunk(chunk: Omit<Chunk, 'createdAt' | 'category'> & { category?: ChunkCategory }): Chunk {
  const chunks = loadChunks();
  const category = chunk.category ?? classifyChunk(chunk.name, chunk.description);
  const full: Chunk = {
    ...chunk,
    category,
    createdAt: Date.now(),
  };
  // 同 ID 覆盖
  const idx = chunks.findIndex(c => c.id === full.id);
  if (idx >= 0) chunks[idx] = full;
  else chunks.push(full);
  saveChunks(chunks);
  return full;
}

// ─── 轮次总结管理 ────────────────────────────────────────────

/** 设置当前轮次的总结（AI 生成后调用） */
export function setPendingSummary(summary: RoundSummary): void {
  pendingSummary = summary;
}

/** 获取当前待处理的总结 */
export function getPendingSummary(): RoundSummary | null {
  return pendingSummary;
}

/** 清除待处理总结 */
export function clearPendingSummary(): void {
  pendingSummary = null;
}

/** 标记某项已入库 */
export function markSummaryItemSaved(round: number, itemId: string): boolean {
  if (!pendingSummary || pendingSummary.round !== round) return false;
  const item = pendingSummary.items.find(i => i.id === itemId);
  if (item) {
    item.saved = true;
    return true;
  }
  return false;
}

// ─── 匹配相关 chunks（对话前注入用）──────────────────────────

/**
 * 根据用户输入语义匹配相关 chunks
 * 简单实现：关键词重叠度
 */
export function matchChunks(userInput: string, topN = 3): Chunk[] {
  const chunks = loadChunks();
  if (chunks.length === 0) return [];

  const inputLower = userInput.toLowerCase();
  const scored = chunks.map(c => {
    let score = 0;
    // 关键词匹配
    for (const kw of c.keywords) {
      if (inputLower.includes(kw.toLowerCase())) score += 2;
    }
    // 名称匹配
    if (inputLower.includes(c.name.toLowerCase())) score += 3;
    // 技术栈匹配
    for (const ts of c.techStack) {
      if (inputLower.includes(ts.toLowerCase())) score += 1;
    }
    return { chunk: c, score };
  });

  return scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map(s => s.chunk);
}

/** 重置缓存（测试用） */
export function _resetChunkCache(): void {
  chunksCache = null;
  pendingSummary = null;
}
