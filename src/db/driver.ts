// ============================================================
// SQLite 驱动适配层 — Bun / Node 双 runtime
// ============================================================
// Bun 下用 bun:sqlite（零原生依赖），Node 下用 better-sqlite3
// （有预编译二进制，npm install 时自动下载）。
//
// 上层代码统一用本文件导出的 Database 类，调用方式按 bun:sqlite
// 习惯：
//   db.run(sql)                 → 执行无参数语句
//   db.run(sql, [...bindings])  → 执行带参数语句，返回 { changes, lastInsertRowid }
//   db.query(sql).all()         → 查询所有行
//   db.query(sql).get()         → 查询单行
//   db.transaction(fn)          → 事务（调用返回值才执行）
// ============================================================

interface RunResult {
  changes: number
  lastInsertRowid: number | bigint
}

interface Stmt {
  all(...bindings: unknown[]): unknown[]
  get(...bindings: unknown[]): unknown
  run(...bindings: unknown[]): RunResult
}

/**
 * 统一的 Database 类型 — 跨运行时。
 * 内部 impl 在 Bun 下是 bun:sqlite 实例，Node 下是 better-sqlite3 实例。
 * 对外暴露的 API 兼容 bun:sqlite 习惯（query/run/transaction）。
 */
export class Database {
  /** 内部驱动实例。drizzle 在 Bun 下直接消费此对象。 */
  readonly impl: {
    run: (sql: string, ...bindings: unknown[]) => RunResult
    exec: (sql: string) => void
    query: (sql: string) => Stmt
    prepare: (sql: string) => Stmt
    transaction: <T>(fn: () => T) => () => T
    close: () => void
    pragma?: (s: string) => unknown
  }

  /** better-sqlite3 原生实例（仅 Node runtime 下存在，drizzle-orm/better-sqlite3 用）。 */
  readonly better?: unknown

  constructor(path: string) {
    if (typeof Bun !== 'undefined') {
      // Bun runtime — 用内置 bun:sqlite（零原生依赖）
      const { Database: BunDb } = require('bun:sqlite')
      const raw = new BunDb(path)
      // bun:sqlite 的 API 与本文档定义一致：run/query/transaction/close
      // 补一个 exec 别名（与 better-sqlite3 对齐）便于 drizzle 等库消费
      this.impl = {
        run: (sql: string, ...bindings: unknown[]): RunResult => {
          // bun:sqlite: db.run(sql, ...bindings) 或 db.run(sql, bindings[])
          if (bindings.length === 0) return raw.run(sql) as RunResult
          if (Array.isArray(bindings[0])) {
            return raw.run(sql, ...(bindings[0] as unknown[])) as RunResult
          }
          return raw.run(sql, ...bindings) as RunResult
        },
        exec: (sql: string): void => {
          raw.run(sql)
        },
        query: (sql: string): Stmt => raw.query(sql) as unknown as Stmt,
        prepare: (sql: string): Stmt => raw.query(sql) as unknown as Stmt,
        transaction: <T>(fn: () => T): (() => T) => raw.transaction(fn),
        close: (): void => raw.close(),
        pragma: (s: string): unknown => raw.query(`PRAGMA ${s}`).all(),
      }
    } else {
      // Node runtime — 用 better-sqlite3（预编译二进制）
      const BetterSqlite = require('better-sqlite3')
      const raw = new BetterSqlite(path)
      this.better = raw
      this.impl = {
        run: (sql: string, ...bindings: unknown[]): RunResult => {
          if (bindings.length === 0) {
            // 无参数：exec 执行多语句
            raw.exec(sql)
            return { changes: 0, lastInsertRowid: 0 }
          }
          // 有参数：bindings[0] 是数组（按 bun:sqlite 习惯）
          const params = Array.isArray(bindings[0])
            ? (bindings[0] as unknown[])
            : bindings
          return raw.prepare(sql).run(...params) as unknown as RunResult
        },
        exec: (sql: string): void => {
          raw.exec(sql)
        },
        query: (sql: string): Stmt => raw.prepare(sql) as unknown as Stmt,
        prepare: (sql: string): Stmt => raw.prepare(sql) as unknown as Stmt,
        transaction: <T>(fn: () => T): (() => T) => raw.transaction(fn),
        close: (): void => raw.close(),
        pragma: (s: string): unknown => raw.pragma(s),
      }
    }
  }

  /** 执行 SQL 语句。无 params 时执行多语句；有 params 时按绑定执行。 */
  run(sql: string, params?: unknown[]): RunResult {
    if (params === undefined) return this.impl.run(sql)
    return this.impl.run(sql, params)
  }

  /** 准备并返回语句对象（支持 .all / .get / .run 链式调用）。 */
  query(sql: string): Stmt {
    return this.impl.query(sql)
  }

  /** 准备并返回语句对象（better-sqlite3 风格别名）。 */
  prepare(sql: string): Stmt {
    return this.impl.prepare(sql)
  }

  /** 执行多语句 SQL（CREATE TABLE / PRAGMA 等无绑定场景）。 */
  exec(sql: string): void {
    this.impl.exec(sql)
  }

  /** 创建事务函数（调用返回值才执行）。 */
  transaction<T>(fn: () => T): () => T {
    return this.impl.transaction(fn)
  }

  /** 关闭连接。 */
  close(): void {
    this.impl.close()
  }

  /** PRAGMA 透传。 */
  pragma(s: string): unknown {
    return this.impl.pragma?.(s)
  }
}
