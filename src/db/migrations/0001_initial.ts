// 0001_initial — 建立归一化 schema 的首版迁移
//
// 创建三张表:
//   sessions  — 会话主表（标题/元数据/时间戳）
//   messages  — 消息表（按会话分组，cursor 排序）
//   migration — 迁移版本表（由 migrator 提前创建，这里 IF NOT EXISTS 兜底）
//
// 说明: 旧实现的 sessions 表（含 data JSON blob）会在 migrator 中
// 先被重命名为 sessions_legacy，因此这里的 CREATE TABLE sessions 不会冲突。
import type { Migration } from './types.js'

export default {
  id: '0001_initial',
  up(db) {
    db.run(`
      CREATE TABLE IF NOT EXISTS sessions (
        id          TEXT PRIMARY KEY NOT NULL,
        title       TEXT NOT NULL DEFAULT '',
        project_id  TEXT,
        cwd         TEXT,
        model       TEXT,
        metadata    TEXT NOT NULL DEFAULT '{}',
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
    `)
    db.run(`
      CREATE TABLE IF NOT EXISTS messages (
        id          TEXT PRIMARY KEY NOT NULL,
        session_id  TEXT NOT NULL,
        role        TEXT NOT NULL,
        content     TEXT NOT NULL DEFAULT '',
        cards       TEXT NOT NULL DEFAULT '{}',
        created_at  INTEGER NOT NULL,
        cursor      INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
    `)
    db.run(`CREATE INDEX IF NOT EXISTS messages_session_idx ON messages (session_id, cursor);`)
  },
} satisfies Migration
