// ============================================================
// 数据层 Schema — drizzle-orm 表定义（SQLite）
// ============================================================
// 这是整个持久化层的"契约"：定义了有哪些表、每张表有哪些列。
// 上层（session.ts 等）通过 drizzle 的查询构建器以类型安全的方式读写。
//
// 设计要点:
//   1. 会话(sessions)与消息(messages)拆分 — 旧实现把所有数据塞进
//      sessions.data 一个 JSON blob，无法索引/查询消息。拆分后支持
//      按会话分页加载消息、按时间排序、独立 cursor 顺序。
//   2. plan / memoryDoc / projectPaths 这类"每会话一份"的复合对象
//      仍以 JSON 存在 sessions.metadata，避免过度归一化。
//   3. 消息的 reasoning / toolCalls / toolResults / usage 存在
//      messages.cards(JSON)，content/role 单列方便检索。
//   4. migration 表记录已应用的迁移，支持可演进的 schema。
// ============================================================

import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core'

// ─── 会话表 ───────────────────────────────────────────────

export const sessions = sqliteTable(
  'sessions',
  {
    /** 会话 ID，如 "sess-1700000000000-abc123" */
    id: text('id').primaryKey(),
    /** 会话标题（取自首条用户消息） */
    title: text('title').notNull().default(''),
    /** 项目 ID（预留，目前用 cwd 标识项目） */
    projectId: text('project_id'),
    /** 会话工作目录 */
    cwd: text('cwd'),
    /** 使用的模型名 */
    model: text('model'),
    /** 复合 JSON: { plan, memoryDoc, projectPaths, lastPrompt } */
    metadata: text('metadata').notNull().default('{}'),
    /** 创建时间（毫秒时间戳） */
    createdAt: integer('created_at').notNull().$defaultFn(() => Date.now()),
    /** 最后更新时间（毫秒时间戳） */
    updatedAt: integer('updated_at').notNull().$defaultFn(() => Date.now()),
  },
)

// ─── 消息表 ───────────────────────────────────────────────

export const messages = sqliteTable(
  'messages',
  {
    /** 消息 ID（全局唯一，uid() 生成） */
    id: text('id').primaryKey(),
    /** 所属会话 ID */
    sessionId: text('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
    /** 角色: user / assistant / system / tool */
    role: text('role').notNull(),
    /** 文本内容 */
    content: text('content').notNull().default(''),
    /** 复合 JSON: { reasoning?, toolCalls?, toolResults?, usage? } */
    cards: text('cards').notNull().default('{}'),
    /** 创建时间（= 消息的 timestamp，毫秒） */
    createdAt: integer('created_at').notNull().$defaultFn(() => Date.now()),
    /** 会话内顺序游标（从 0 递增），保证消息加载顺序稳定 */
    cursor: integer('cursor').notNull(),
  },
  (t) => [index('messages_session_idx').on(t.sessionId, t.cursor)],
)

// ─── 迁移版本表 ───────────────────────────────────────────

export const migrations = sqliteTable('migration', {
  /** 迁移 ID，如 "0001_initial" */
  id: text('id').primaryKey(),
  /** 应用完成时间（毫秒） */
  timeCompleted: integer('time_completed').notNull(),
})

// ─── 派生类型 ─────────────────────────────────────────────

export type SessionRow = typeof sessions.$inferSelect
export type NewSessionRow = typeof sessions.$inferInsert
export type MessageRow = typeof messages.$inferSelect
export type NewMessageRow = typeof messages.$inferInsert
export type MigrationRow = typeof migrations.$inferSelect
