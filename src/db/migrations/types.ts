// 迁移的统一类型定义
import type { Database } from '../driver.js'

/**
 * 一次迁移:
 *   - id: 唯一标识，按字典序排序后顺序应用
 *   - up: 在事务中执行，接收统一 Database 适配层实例
 */
export interface Migration {
  id: string
  up: (db: Database) => void
}
