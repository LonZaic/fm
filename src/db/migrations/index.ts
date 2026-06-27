// 迁移注册表 — 所有迁移按 id 字典序排列在此
//
// 新增迁移步骤:
//   1. 在本目录新建 NNNN_name.ts，导出 satisfies Migration
//   2. 在此 import 并加入 migrations 数组
//   3. 保持数组按 id 升序
import type { Migration } from './types.js'
import m0001 from './0001_initial.js'

export const migrations: Migration[] = [m0001]

export type { Migration } from './types.js'
