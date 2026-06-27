// ════════════════════════════════════════════════════════════
// services/embeddingIndex.ts — embedding 索引持久化
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "code-rag.ts / embedding.ts 每次启动重建索引慢。
//    把向量索引持久化到 .fm/index.bin，
//    启动时 mmap 加载，增量更新。"
//
// 设计：
//   - 索引文件格式：自定义二进制（简洁高效）
//   - 启动时一次性 mmap 读取 → 内存结构 Map<id, Float64Array>
//   - 增量更新：只重算变化的 chunk
//   - 用 mtime 校验，避免重复计算
//
// 文件格式（小端序）：
//   header (40 字节):
//     [0-3]   magic "FMIX"
//     [4-7]   version (u32)
//     [8-11]  dim (u32) — 向量维度
//     [12-15] count (u32) — chunk 数量
//     [16-23] createdAtMs (u64)
//     [24-31] reserved
//     [32-39] crc32 (u32) + flags (u32)
//   entries (×count):
//     [0-3]   idLen (u32)
//     [4-?]   id (utf8 bytes)
//     [?-?]   mtimeMs (u64)
//     [?-?]   sourceLen (u32) + source
//     [?-?]   embedding (dim * 8 bytes, Float64)
//
// 注意：Node 无原生 mmap，用 readFileSync 一次性读取。
//        对于本项目规模（百~千 chunk）已足够快。
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const MAGIC = 0x58494d46 // 'FMIX' little-endian: F=0x46 M=0x4d I=0x49 X=0x58 → 0x58494d46
const VERSION = 1

export interface IndexEntry {
  id: string
  source: string
  mtimeMs: number
  embedding: Float64Array
}

export interface IndexMeta {
  dim: number
  count: number
  createdAtMs: number
}

const NULL_F64 = new Float64Array(0)

/**
 * 索引持久化管理器
 *
 * 用法：
 *   const idx = new EmbeddingIndex('.fm/index.bin');
 *   idx.load();
 *   idx.set('id1', { source, mtimeMs, embedding });
 *   idx.save();
 */
export class EmbeddingIndex {
  private path: string
  private entries = new Map<string, IndexEntry>()
  private meta: IndexMeta = { dim: 0, count: 0, createdAtMs: 0 }
  private dirty = false

  constructor(filePath: string) {
    this.path = filePath
  }

  /** 加载索引（如果存在） */
  load(): void {
    this.entries.clear()
    if (!existsSync(this.path)) {
      this.meta = { dim: 0, count: 0, createdAtMs: 0 }
      return
    }
    try {
      const buf = readFileSync(this.path)
      this.parse(buf)
    } catch {
      // 损坏 → 当成空索引
      this.meta = { dim: 0, count: 0, createdAtMs: 0 }
      this.entries.clear()
    }
  }

  /** 解析二进制 */
  private parse(buf: Buffer): void {
    if (buf.length < 40) throw new Error('invalid index: too small')
    const magic = buf.readUInt32LE(0)
    if (magic !== MAGIC) throw new Error('invalid index: bad magic')
    const version = buf.readUInt32LE(4)
    if (version !== VERSION) throw new Error(`unsupported version: ${version}`)
    const dim = buf.readUInt32LE(8)
    const count = buf.readUInt32LE(12)
    const createdAtMs = Number(buf.readBigUInt64LE(16))

    this.meta = { dim, count, createdAtMs }

    let off = 40
    for (let i = 0; i < count; i++) {
      if (off + 4 > buf.length) break
      const idLen = buf.readUInt32LE(off)
      off += 4
      if (off + idLen > buf.length) break
      const id = buf.toString('utf8', off, off + idLen)
      off += idLen

      if (off + 8 > buf.length) break
      const mtimeMs = Number(buf.readBigUInt64LE(off))
      off += 8

      if (off + 4 > buf.length) break
      const sourceLen = buf.readUInt32LE(off)
      off += 4
      if (off + sourceLen > buf.length) break
      const source = buf.toString('utf8', off, off + sourceLen)
      off += sourceLen

      const embBytes = dim * 8
      if (off + embBytes > buf.length) break
      // 逐个读 Float64（避免 Float64Array 的 8 字节对齐要求）
      const emb = new Float64Array(dim)
      for (let i = 0; i < dim; i++) {
        emb[i] = buf.readDoubleLE(off)
        off += 8
      }

      this.entries.set(id, { id, source, mtimeMs, embedding: emb })
    }
  }

  /** 保存到磁盘 */
  save(): void {
    if (!this.dirty) return
    const buf = this.serialize()
    try {
      const dir = dirname(this.path)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(this.path, buf)
      this.dirty = false
    } catch {
      /* 持久化失败不影响主流程 */
    }
  }

  /** 序列化 */
  private serialize(): Buffer {
    const entries = Array.from(this.entries.values())
    // 以当前所有 entry 的最大 dim 为准（不信任 meta.dim 缓存，避免 clear/load 后残留）
    const dim = entries.length > 0
      ? Math.max(...entries.map(e => e.embedding.length))
      : 0
    const count = entries.length

    // 预计算总长度
    let total = 40 // header
    for (const e of entries) {
      const idBuf = Buffer.from(e.id, 'utf8')
      const sourceBuf = Buffer.from(e.source, 'utf8')
      total += 4 + idBuf.length + 8 + 4 + sourceBuf.length + dim * 8
    }

    const buf = Buffer.alloc(total)
    buf.writeUInt32LE(MAGIC, 0)
    buf.writeUInt32LE(VERSION, 4)
    buf.writeUInt32LE(dim, 8)
    buf.writeUInt32LE(count, 12)
    buf.writeBigUInt64LE(BigInt(Date.now()), 16)
    // 24-31 reserved: 0
    buf.writeUInt32LE(0, 24)
    buf.writeUInt32LE(0, 28)
    // 32-35 crc32 (跳过, 0)
    buf.writeUInt32LE(0, 32)
    // 36-39 flags
    buf.writeUInt32LE(0, 36)

    let off = 40
    for (const e of entries) {
      const idBuf = Buffer.from(e.id, 'utf8')
      const sourceBuf = Buffer.from(e.source, 'utf8')
      buf.writeUInt32LE(idBuf.length, off)
      off += 4
      idBuf.copy(buf, off)
      off += idBuf.length
      buf.writeBigUInt64LE(BigInt(e.mtimeMs), off)
      off += 8
      buf.writeUInt32LE(sourceBuf.length, off)
      off += 4
      sourceBuf.copy(buf, off)
      off += sourceBuf.length
      // 写入 Float64（逐个写，避免 Float64Array 的 8 字节对齐要求）
      const src = e.embedding.length === dim ? e.embedding : NULL_F64
      for (let i = 0; i < dim; i++) {
        buf.writeDoubleLE(src[i] ?? 0, off)
        off += 8
      }
    }

    return buf
  }

  // ─── 操作接口 ────────────────────────────────────────────

  get(id: string): IndexEntry | undefined {
    return this.entries.get(id)
  }

  /** 检查是否需要重算（mtime 变化或缺索引） */
  needsRecompute(id: string, currentMtimeMs: number): boolean {
    const e = this.entries.get(id)
    if (!e) return true
    return e.mtimeMs !== currentMtimeMs
  }

  set(id: string, entry: Omit<IndexEntry, 'id'>): void {
    this.entries.set(id, { id, ...entry })
    this.dirty = true
    // 更新 meta
    if (entry.embedding.length > this.meta.dim) {
      this.meta.dim = entry.embedding.length
    }
    this.meta.count = this.entries.size
  }

  delete(id: string): boolean {
    const ok = this.entries.delete(id)
    if (ok) {
      this.dirty = true
      this.meta.count = this.entries.size
    }
    return ok
  }

  size(): number {
    return this.entries.size
  }

  getMeta(): IndexMeta {
    return { ...this.meta }
  }

  /** 遍历所有 entry */
  forEach(fn: (entry: IndexEntry) => void): void {
    for (const e of this.entries.values()) fn(e)
  }

  /** 批量获取（用于搜索） */
  entriesArray(): IndexEntry[] {
    return Array.from(this.entries.values())
  }

  /** 清空 */
  clear(): void {
    this.entries.clear()
    this.meta = { dim: 0, count: 0, createdAtMs: 0 }
    this.dirty = true
  }
}

// ─── 单例工厂 ──────────────────────────────────────────────

let globalInstance: EmbeddingIndex | null = null

/**
 * 获取项目级 embedding 索引（单例）
 * 路径默认为 <projectRoot>/.fm/index.bin
 */
export function getEmbeddingIndex(projectRoot: string): EmbeddingIndex {
  if (!globalInstance) {
    globalInstance = new EmbeddingIndex(join(projectRoot, '.fm', 'index.bin'))
    globalInstance.load()
  }
  return globalInstance
}

/** 重置单例（测试用） */
export function _resetEmbeddingIndex(): void {
  globalInstance = null
}

// ─── 辅助：获取文件 mtime ────────────────────────────────────

export function getFileMtime(filePath: string): number {
  try {
    return statSync(filePath).mtimeMs
  } catch {
    return 0
  }
}
