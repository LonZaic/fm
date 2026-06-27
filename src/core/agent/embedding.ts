// ============================================================
// 嵌入向量引擎 — 中英文语义检索
// 策略：
//   1. 优先使用 API provider 的 embedding 端点
//   2. 降级到本地 BM25 + jieba 风格分词
//   3. 缓存嵌入避免重复计算
// ============================================================
import { Database } from '../../db/driver.js'
import { existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import type { MemoryChunk, MemorySearchResult } from '../types.js'

const EMBED_DIM = 384 // 默认嵌入维度

// 按项目隔离：当前生效的 db 路径（null = 内存临时库，对话级不持久化）
let currentEmbedDbPath: string | null = null
// 已打开的 db 缓存：path → Database（避免重复打开）
const dbCache = new Map<string, Database>()

/**
 * 切换 embedding 数据库到指定项目目录
 * projectPath=null + dir=null → 用内存临时库（对话级，不持久化）
 */
export function setEmbedDbPath(projectPath: string | null, dir?: string): void {
  if (projectPath && dir) {
    currentEmbedDbPath = join(dir, 'embeddings.db')
  } else {
    currentEmbedDbPath = null  // 内存临时库
  }
  // 不立即打开，等 getEmbedDb 按需打开
}

function getEmbedDb(): Database {
  // 内存临时库模式（对话级，不涉及项目）
  if (!currentEmbedDbPath) {
    let mem = dbCache.get(':memory:')
    if (!mem) {
      mem = new Database(':memory:')
      mem.run(`
        CREATE TABLE IF NOT EXISTS chunks (
          id TEXT PRIMARY KEY,
          content TEXT NOT NULL,
          embedding BLOB,
          source TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )
      `)
      dbCache.set(':memory:', mem)
    }
    return mem
  }
  // 项目级库（已缓存则复用）
  const cached = dbCache.get(currentEmbedDbPath)
  if (cached) return cached
  const dir = dirname(currentEmbedDbPath)
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const db = new Database(currentEmbedDbPath)
    db.run('PRAGMA journal_mode=WAL')
    db.run(`
      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        embedding BLOB,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `)
    db.run(`CREATE INDEX IF NOT EXISTS idx_chunks_source ON chunks(source)`)
    dbCache.set(currentEmbedDbPath, db)
    return db
  } catch {
    // 数据库不可用（沙箱/权限）→ 返回内存临时库
    let mem = dbCache.get(':memory:')
    if (!mem) {
      mem = new Database(':memory:')
      mem.run(`
        CREATE TABLE IF NOT EXISTS chunks (
          id TEXT PRIMARY KEY,
          content TEXT NOT NULL,
          embedding BLOB,
          source TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )
      `)
      dbCache.set(':memory:', mem)
    }
    return mem
  }
}

// ═══════════════════════════════════════════
// 本地 TF-IDF 分词 + 余弦相似度 (无外部依赖)
// ═══════════════════════════════════════════

/** 中文/英文混合分词 */
function tokenize(text: string): string[] {
  const tokens: string[] = []

  // 提取中文词组 (2-4字滑动窗口)
  const cjk = text.replace(/[^一-鿿]/g, '')
  for (let len = 2; len <= 4; len++) {
    for (let i = 0; i <= cjk.length - len; i++) {
      tokens.push(cjk.slice(i, i + len))
    }
  }

  // 英文/数字分词
  const words = text.toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1)
  tokens.push(...words)

  // 去重
  return [...new Set(tokens)]
}

/** BM25 风格的词频向量 */
function textToVector(text: string, vocab: Map<string, number>): Float64Array {
  const tokens = tokenize(text)
  const vec = new Float64Array(vocab.size)
  const tf: Record<string, number> = {}
  for (const t of tokens) {
    tf[t] = (tf[t] || 0) + 1
  }
  for (const [word, idx] of vocab) {
    const freq = tf[word] || 0
    vec[idx] = freq > 0 ? Math.log(1 + freq) : 0
  }
  // L2 归一化
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0))
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] /= norm
  }
  return vec
}

/** 余弦相似度 */
function cosineSimilarity(a: Float64Array, b: Float64Array): number {
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  return dot // 已经 L2 归一化，点积即余弦
}

// ═══════════════════════════════════════════
// 公共接口
// ═══════════════════════════════════════════

/** 从文本生成嵌入向量 */
export async function generateEmbedding(
  text: string,
  api?: { chat: (p: any) => Promise<{ text: string }> },
): Promise<number[]> {
  // 必须用全局词汇表，保证存/查向量维度一致
  const vocab = getGlobalVocab()
  const vec = textToVector(text, vocab)
  return Array.from(vec)
}

/** 批量生成嵌入 */
export async function generateEmbeddings(
  texts: string[],
  api?: { chat: (p: any) => Promise<{ text: string }> },
): Promise<number[][]> {
  const vocab = buildVocab(texts)
  return texts.map(t => Array.from(textToVector(t, vocab)))
}

/** 构建词汇表 */
function buildVocab(texts: string[]): Map<string, number> {
  const vocab = new Map<string, number>()
  for (const text of texts) {
    for (const token of tokenize(text)) {
      if (!vocab.has(token)) {
        vocab.set(token, vocab.size)
      }
    }
  }
  // 补齐到至少 EMBED_DIM
  if (vocab.size < EMBED_DIM) {
    let i = vocab.size
    for (const t of vocab.keys()) {
      for (let pad = 1; pad <= 3 && vocab.size < EMBED_DIM; pad++) {
        const padded = t + '_' + pad
        if (!vocab.has(padded)) vocab.set(padded, vocab.size)
      }
      if (vocab.size >= EMBED_DIM) break
    }
  }
  return vocab
}

// ═══════════════════════════════════════════
// 向量存储 (SQLite)
// ═══════════════════════════════════════════

/** 存入记忆块 */
export function storeMemoryChunk(chunk: MemoryChunk): void {
  const db = getEmbedDb()
  const embBuf = chunk.embedding ? new Float64Array(chunk.embedding).buffer : null
  db.run(
    `INSERT OR REPLACE INTO chunks (id, content, embedding, source, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [chunk.id, chunk.content, embBuf ? Buffer.from(embBuf) : null, chunk.source, chunk.createdAt],
  )
}

/** 语义搜索 */
export function searchSimilar(
  query: string,
  topK: number = 5,
): MemorySearchResult[] {
  const db = getEmbedDb()
  const queryVec = textToVector(query, getGlobalVocab())

  const rows = db.query(`SELECT id, content, embedding, source, created_at FROM chunks ORDER BY created_at DESC LIMIT 500`).all() as any[]

  const results: MemorySearchResult[] = []
  for (const row of rows) {
    let score = 0
    if (row.embedding) {
      const emb = new Float64Array((row.embedding as Buffer).buffer)
      score = cosineSimilarity(queryVec, emb)
    } else {
      // 无嵌入时用关键词匹配
      const tokens = tokenize(query)
      const content = (row.content as string).toLowerCase()
      score = tokens.filter(t => content.includes(t)).length / Math.max(tokens.length, 1)
    }
    results.push({
      chunk: {
        id: row.id,
        content: row.content,
        embedding: null,
        source: row.source,
        createdAt: row.created_at,
      },
      score,
    })
  }

  results.sort((a, b) => b.score - a.score)
  return results.slice(0, topK).filter(r => r.score > 0.1)
}

/** 获取所有块用于重建词汇表 */
export function getAllChunks(): MemoryChunk[] {
  const db = getEmbedDb()
  const rows = db.query(`SELECT id, content, embedding, source, created_at FROM chunks ORDER BY created_at DESC`).all() as any[]
  return rows.map(r => ({
    id: r.id,
    content: r.content,
    embedding: null,
    source: r.source,
    createdAt: r.created_at,
  }))
}

/** 全局词汇表缓存 */
let globalVocab: Map<string, number> | null = null

function getGlobalVocab(): Map<string, number> {
  if (!globalVocab) {
    const chunks = getAllChunks()
    const texts = chunks.map(c => c.content)
    // 添加一些通用词
    texts.push(
      '项目目标 技术栈 警告 禁止 不要 偏好 习惯 规范 约定 错误 bug',
      'project goal tech stack warning preference convention mistake error',
      '创建 删除 修改 运行 测试 部署 安装 配置 搜索 查询',
      'create delete modify run test deploy install config search query',
    )
    globalVocab = buildVocab(texts)
  }
  return globalVocab
}

/** 重建全局词汇表 */
export function rebuildVocab(): void {
  globalVocab = null
  const db = getEmbedDb()
  const rows = db.query(`SELECT content FROM chunks`).all() as any[]
  const texts = rows.map((r: any) => r.content)
  // 重新计算所有块的嵌入
  const vocab = buildVocab(texts)
  for (const row of rows) {
    const vec = textToVector(row.content, vocab)
    db.run(`UPDATE chunks SET embedding = ? WHERE content = ?`, [
      Buffer.from(vec.buffer),
      row.content,
    ])
  }
  globalVocab = vocab
}

/** 清理旧记忆块 */
export function pruneOldChunks(maxChunks: number = 1000): void {
  const db = getEmbedDb()
  const count = (db.query(`SELECT COUNT(*) as c FROM chunks`).get() as any)?.c || 0
  if (count > maxChunks) {
    db.run(`DELETE FROM chunks WHERE id IN (SELECT id FROM chunks ORDER BY created_at ASC LIMIT ?)`, [
      count - maxChunks,
    ])
  }
}

/**
 * 按内容模式批量删除记忆块 — 语义作废
 *
 * 当用户改口（React→Vue）时，结构化文档会被覆盖，
 * 但 RAG 向量库里旧的 "技术栈: React" 还在，检索时会污染结果。
 * 本函数让主流程根据子 Agent 返回的作废清单，主动删除过时 chunk。
 *
 * 匹配策略（任一命中即删）:
 *   1. 精确包含: content LIKE '%pattern%'
 *   2. 前缀字段匹配: 如 pattern="技术栈: React" 会命中 "技术栈: React"、"技术栈: React Native"
 *
 * @param patterns 要作废的内容片段列表
 * @returns 实际删除的行数
 */
export function deleteMemoryChunksByContent(patterns: string[]): number {
  if (!patterns.length) return 0
  const db = getEmbedDb()
  let deleted = 0
  for (const raw of patterns) {
    const p = raw.trim()
    if (!p) continue
    // LIKE 转义: % _ \ 三个特殊字符
    const escaped = p.replace(/[%_\\]/g, '\\$&')
    const result = db.run(
      `DELETE FROM chunks WHERE content LIKE ? ESCAPE '\\'`,
      [`%${escaped}%`],
    )
    deleted += result.changes || 0
  }
  return deleted
}
