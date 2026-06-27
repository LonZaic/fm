// ============================================================
// SQLite 连接层 — 单例 + 迁移触发点
// ============================================================
// 单例连接，懒加载：首次访问时
//   1. 打开/创建 ~/.forgemeteor/data.db
//   2. 开启 WAL / busy_timeout / foreign_keys
//   3. 应用迁移（含旧数据自动搬运）
//   4. 构造 drizzle 类型安全客户端
//
// 运行时: Bun 下用 bun:sqlite + drizzle-orm/bun-sqlite，
//         Node 下用 better-sqlite3 + drizzle-orm/better-sqlite3。
//         drizzle 是 ESM-only，必须 dynamic import，故 getDb 为 async。
// ============================================================

import { Database } from './driver.js'
import * as schema from './schema.js'
import { applyMigrations } from './migrator.js'
import { homedir } from 'os'
import { mkdirSync, existsSync } from 'fs'
import { dirname, join } from 'path'
// type-only imports — 编译期擦除，运行时不触发 drizzle-orm/bun-sqlite 的 'bun:sqlite' 加载
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'

/**
 * 数据库文件路径 — 全局存储在 ~/.forgemeteor/data.db
 * 用绝对路径避免从不同目录启动读不到之前的会话。
 */
const DB_PATH = join(homedir(), '.forgemeteor', 'data.db')

/**
 * drizzle 客户端类型（带 schema，支持 db.query.sessions 等）。
 * 类型按 Bun 侧（与历史代码一致），运行时双适配。
 */
export type DrizzleDB = BunSQLiteDatabase<typeof schema>

let rawDb: Database | null = null
let drizzleDb: DrizzleDB | null = null

/**
 * 获取原始连接（单例）。
 * 首次调用会触发目录创建、PRAGMA 设置与迁移。
 */
export function getRawDb(): Database {
  if (rawDb) return rawDb

  const dir = dirname(DB_PATH)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })

  const db = new Database(DB_PATH)
  // WAL: 写不阻塞读
  db.run('PRAGMA journal_mode=WAL')
  // 锁等待 5 秒，避免立即报错
  db.run('PRAGMA busy_timeout=5000')
  // 开启外键约束（messages.session_id 级联删除依赖此）
  db.run('PRAGMA foreign_keys=ON')

  // 应用迁移（幂等）
  applyMigrations(db)

  rawDb = db
  return db
}

/**
 * 获取 drizzle 客户端（单例，async）。
 * 上层用 db.select()/insert()/delete() 等类型安全 API。
 *
 * Bun 下用 drizzle-orm/bun-sqlite，Node 下用 drizzle-orm/better-sqlite3。
 * drizzle 是 ESM-only，必须 dynamic import。
 */
export async function getDb(): Promise<DrizzleDB> {
  if (drizzleDb) return drizzleDb
  const raw = getRawDb()
  if (typeof Bun !== 'undefined') {
    const { drizzle } = await import('drizzle-orm/bun-sqlite')
    drizzleDb = drizzle(raw.impl as unknown as never, { schema }) as DrizzleDB
  } else {
    const { drizzle } = await import('drizzle-orm/better-sqlite3')
    if (!raw.better) throw new Error('better-sqlite3 raw instance missing on driver')
    drizzleDb = drizzle(raw.better as never, { schema }) as unknown as DrizzleDB
  }
  return drizzleDb
}
