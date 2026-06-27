// ============================================================
// 迁移器 — 版本表 + 顺序应用 + 旧数据迁移
// ============================================================
// 职责:
//   1. 维护 migration 版本表，记录已应用的迁移
//   2. 按顺序应用未执行的迁移（每条独立事务）
//   3. 首次升级时检测旧 schema（sessions 表含 data JSON blob），
//      重命名为 sessions_legacy，建新表后把数据搬到归一化结构
//
// 幂等性: 重复调用安全 — 已应用的迁移跳过，旧数据只搬一次。
// ============================================================

import type { Database } from './driver.js'
import { migrations } from './migrations/index.js'

/** migration 版本表的建表语句（migrator 自身先确保它存在） */
const MIGRATION_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS migration (
    id             TEXT PRIMARY KEY NOT NULL,
    time_completed INTEGER NOT NULL
  );
`

/** 读取已应用的迁移 id 集合 */
function appliedSet(db: Database): Set<string> {
  const rows = db.query('SELECT id FROM migration').all() as Array<{ id: string }>
  return new Set(rows.map((r) => r.id))
}

/**
 * 检测是否存在旧版 sessions 表（含 data 列、无 metadata 列）。
 * 旧实现把 messages/plan/memoryDoc 全塞进 sessions.data 这个 JSON blob。
 */
function detectLegacySessions(db: Database): boolean {
  const row = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")
    .get() as { name: string } | null
  if (!row) return false
  const cols = db.query('PRAGMA table_info(sessions)').all() as Array<{ name: string }>
  const hasData = cols.some((c) => c.name === 'data')
  const hasMetadata = cols.some((c) => c.name === 'metadata')
  return hasData && !hasMetadata
}

/**
 * 从旧消息列表提取最后一条有效用户消息作为预览。
 * 与 session.ts 的 extractLastPrompt 逻辑保持一致（跳过系统注入提示）。
 */
function extractLastPrompt(msgs: Array<Record<string, unknown>>): string | undefined {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!
    if (m.role === 'user' && typeof m.content === 'string') {
      const text = (m.content as string).trim()
      if (!/^\[系统\]|\[自动验证回路\]|^---$|^已暂停|^已恢复/.test(text)) {
        return text.length > 60 ? text.slice(0, 60) + '...' : text
      }
    }
  }
  return undefined
}

/**
 * 把旧 sessions_legacy 数据搬到新归一化表。
 * 在一个事务里完成，失败则整体回滚（sessions_legacy 保留，可重试）。
 */
function migrateLegacyData(db: Database): void {
  const legacyExists = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions_legacy'")
    .get() as { name: string } | null
  if (!legacyExists) return

  const rows = db
    .query('SELECT id, name, data, created_at, updated_at FROM sessions_legacy')
    .all() as Array<{
    id: string
    name: string
    data: string
    created_at: number
    updated_at: number
  }>

  const tx = db.transaction(() => {
    for (const row of rows) {
      let parsed: {
        messages?: Array<Record<string, unknown>>
        plan?: unknown
        memoryDoc?: unknown
        projectPaths?: string[]
      } = {}
      try {
        parsed = JSON.parse(row.data || '{}')
      } catch {
        parsed = {}
      }
      const msgs = Array.isArray(parsed.messages) ? parsed.messages : []
      const metadata = JSON.stringify({
        plan: parsed.plan ?? null,
        memoryDoc: parsed.memoryDoc ?? {},
        projectPaths: parsed.projectPaths ?? [],
        lastPrompt: extractLastPrompt(msgs),
      })

      db.run(
        'INSERT OR REPLACE INTO sessions (id, title, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [row.id, row.name || '', metadata, row.created_at, row.updated_at],
      )

      // 每条消息: 核心 4 字段拆列，其余（含 reasoning/toolCalls/toolResults/usage
      // 及任何运行时附加字段）整体存 cards，与 session.ts 的 messageToRow 行为一致。
      let cursor = 0
      for (const m of msgs) {
        const { id, role, content, timestamp, ...rest } = m
        const mid = (id as string) || `${row.id}-${cursor}`
        const roleStr = (role as string) || 'user'
        const contentStr =
          typeof content === 'string' ? content : JSON.stringify(content ?? '')
        const cards = JSON.stringify(rest)
        const createdAt = (timestamp as number) || row.created_at
        db.run(
          'INSERT OR REPLACE INTO messages (id, session_id, role, content, cards, created_at, cursor) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [mid, row.id, roleStr, contentStr, cards, createdAt, cursor],
        )
        cursor++
      }
    }
    // 搬运完成，删除旧表（事务内，失败可回滚）
    db.run('DROP TABLE sessions_legacy')
  })

  tx()
}

/**
 * 应用所有待执行的迁移。
 *
 * 流程:
 *   1. 确保 migration 版本表存在
 *   2. 读取已应用集合
 *   3. 若集合为空且检测到旧 sessions 表 → 重命名为 sessions_legacy
 *   4. 顺序应用每条未执行的迁移（各自事务）
 *   5. 若第 3 步重命名过 → 执行旧数据搬运
 *
 * @param db 原始 bun:sqlite 连接
 * @returns 是否执行了旧数据搬运（用于日志/调试）
 */
export function applyMigrations(db: Database): boolean {
  db.run(MIGRATION_TABLE_SQL)

  const applied = appliedSet(db)
  let renamedLegacy = false

  // 首次升级：检测并隔离旧 sessions 表
  if (applied.size === 0 && detectLegacySessions(db)) {
    db.run('ALTER TABLE sessions RENAME TO sessions_legacy')
    renamedLegacy = true
  }

  // 顺序应用待执行迁移
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue
    const runOne = db.transaction(() => {
      migration.up(db)
      db.run('INSERT INTO migration (id, time_completed) VALUES (?, ?)', [
        migration.id,
        Date.now(),
      ])
    })
    runOne()
  }

  // 旧数据搬运（仅在首次升级且有旧表时）
  if (renamedLegacy) {
    migrateLegacyData(db)
  }

  return renamedLegacy
}
