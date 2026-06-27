// ============================================================
// 文件工具 — 读写文件
// ============================================================
import { readFile, writeFile as fsWriteFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { dirname } from 'path'
import type { ToolDef } from '../types.js'
import { isReadonlyMode, backupFile, checkPathTraversal } from './safety.js'
import { trackFileEdit } from '../agent/file-history.js'

// ─── 当前消息 ID（事务性快照关联用）──
let _currentMessageId = ''
export function setCurrentMessageId(id: string): void { _currentMessageId = id }
export function getCurrentMessageId(): string { return _currentMessageId }

export const fileReadTool: ToolDef = {
  name: 'file_read',
  description: `读取文件内容。

用途：读取文本/代码/配置文件。比 bash cat/head/tail 更安全、输出更结构化。
- 指定 offset 和 limit 可以分段读取大文件
- 结果以带行号的 cat -n 格式呈现
- 读取图片（PNG/JPG）会直接展示
- 读取目录、不存在文件、空文件会返回错误提示

## 使用策略
- **写代码前必读**：要 import 的模块、要修改的文件、同目录类似文件 — 全部先读
- **分段读大文件**：>500 行用 offset/limit 分段，不要一次全读
- **读完后立刻动手**：不要"看完了再想想" — 信息够了就写
- **失败处理**：文件不存在 → 用 glob 确认路径拼写 → 换绝对路径重试`,
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '文件路径（绝对路径）' },
      offset: { type: 'number', description: '起始行数' },
      limit: { type: 'number', description: '读取行数' },
    },
    required: ['path'],
  },
  handler: async (args) => {
    const path = args.path as string
    if (!existsSync(path)) {
      throw new Error(`文件不存在: ${path}`)
    }
    const content = await readFile(path, 'utf-8')
    const lines = content.split('\n')
    const offset = (args.offset as number) || 0
    const limit = (args.limit as number) || lines.length
    return lines.slice(offset, offset + limit).join('\n')
  },
}

export const fileWriteTool: ToolDef = {
  name: 'file_write',
  description: `写入文件到本地文件系统。会自动创建父目录。

规则：
- 如果目标文件已存在，必须先 read_file 读取后才能覆盖。未先读取就覆盖会失败。
- 用于创建新文件或完全重写。局部修改请用 replace_in_file。
- 写入后必须用 read_file 或 bash 验证文件存在且内容正确。
- 绝对不要创建 \`*.md\` 文档文件或 README，除非用户明确要求。

## 写入验证闭环（必须做！不验证等于没写）
1. file_write 写入 → 2. file_read 回读确认 → 3. bash 编译/运行 → 4. 有错就修
- 不要假设写入成功 — 文件系统可能有权限/编码/磁盘问题
- 写入后务必用 file_read 回读前几行确认内容
- 代码文件写入后务必用 bash 编译/运行验证`,
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '文件路径（绝对路径）' },
      content: { type: 'string', description: '要写入的内容' },
    },
    required: ['path', 'content'],
  },
  requiresPermission: true,
  handler: async (args) => {
    if (isReadonlyMode()) {
      throw new Error('只读模式：禁止写入文件')
    }

    const path = args.path as string

    // 路径遍历防护：检查路径不超出项目目录
    const traversalCheck = checkPathTraversal(path)
    if (!traversalCheck.safe) {
      throw new Error(traversalCheck.reason!)
    }

    const content = args.content as string
    const dir = dirname(traversalCheck.resolved)
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true })
    }

    // 写文件前自动备份原文件 + 跟踪改动（事务性）
    const hadOriginal = existsSync(traversalCheck.resolved)
    try { await trackFileEdit(traversalCheck.resolved, getCurrentMessageId()) } catch {}
    if (hadOriginal) {
      await backupFile(traversalCheck.resolved)
    }

    await fsWriteFile(traversalCheck.resolved, content, 'utf-8')
    return `文件已写入: ${path}（${content.length} 字符）${hadOriginal ? '，原文件已备份' : ''}`
  },
}
