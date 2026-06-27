// ============================================================
// Edit 工具 — 精确字符串替换（抄 Claude Code Edit 工具）
// ============================================================
// 这是 replace_in_file 的实现。
// 与 file_write（整个覆盖）不同，这个工具做精确的局部修改。
//
// 行为:
//   1. 读取目标文件
//   2. 查找 old_string（必须精确匹配，包括空白和缩进）
//   3. 如果找到且唯一 → 替换为 new_string
//   4. 如果 replace_all: true → 替换所有出现
//   5. 自动备份原文件
//   6. 回写文件
// ============================================================
import { readFile, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import type { ToolDef } from '../types.js'
import { isReadonlyMode, backupFile, checkPathTraversal } from './safety.js'
import { trackFileEdit } from '../agent/file-history.js'
import { getCurrentMessageId } from './file.js'

export const editTool: ToolDef = {
  name: 'replace_in_file',
  description: `对文件执行精确的字符串替换。用于局部修改，不重写整个文件。

## 何时用 replace_in_file
✅ 修改函数体内的几行代码
✅ 修改变量名、常量值、配置项
✅ 添加/删除某个代码块
✅ 修复拼写错误

## 何时不用（用 file_write 代替）
❌ 创建新文件
❌ 完全重写整个文件
❌ 修改超过文件 50% 的内容

## 重要规则
- **old_string 必须精确匹配**原文，包括所有空白、缩进、换行
- **old_string 必须唯一**在文件中（除非设置 replace_all: true）
- 从 Read 工具复制过来的行已经去掉了行号前缀（"行号|"），要用去前缀后的内容
- 尽量用最少的上下文让 old_string 唯一：3-5 行为佳
- 匹配失败时，检查是否有不可见字符差异（全角/半角空格、tab vs 空格）
- 修改后务必用 file_read 回读验证

## 参数
- file_path: 要修改的文件绝对路径
- old_string: 要被替换的文本（必须精确匹配原文）
- new_string: 替换后的新文本
- replace_all: 是否替换所有匹配（默认 false，只替换第一个）`,

  parameters: {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: '要修改的文件的绝对路径',
      },
      old_string: {
        type: 'string',
        description: '要被替换的文本 — 必须和文件中已有的文本完全一致，包括所有空白和缩进',
      },
      new_string: {
        type: 'string',
        description: '替换后的新文本',
      },
      replace_all: {
        type: 'boolean',
        description: '是否替换文件中的所有匹配项（默认 false，只替换第一个匹配）',
      },
    },
    required: ['file_path', 'old_string', 'new_string'],
  },

  requiresPermission: true, // 写操作需要用户确认

  handler: async (args) => {
    if (isReadonlyMode()) {
      throw new Error('只读模式：禁止修改文件')
    }

    const filePath = args.file_path as string

    // 路径遍历防护
    const traversalCheck = checkPathTraversal(filePath)
    if (!traversalCheck.safe) {
      throw new Error(traversalCheck.reason!)
    }
    const safePath = traversalCheck.resolved

    const oldString = args.old_string as string
    const newString = args.new_string as string
    const replaceAll = (args.replace_all as boolean) || false

    // ── 验证参数 ──────────────────────────────────
    if (!oldString) {
      throw new Error('old_string 不能为空')
    }
    if (oldString === newString) {
      throw new Error('old_string 和 new_string 相同，无需替换')
    }

    // ── 读取文件 ──────────────────────────────────
    if (!existsSync(safePath)) {
      throw new Error(`文件不存在: ${filePath}\n用 glob 确认路径拼写是否正确。`)
    }

    const content = await readFile(safePath, 'utf-8')

    // ── 查找匹配 ──────────────────────────────────
    // 统计 old_string 在文件中出现了几次
    let matchCount = 0
    let matchIndex = -1
    let searchFrom = 0

    while (true) {
      const idx = content.indexOf(oldString, searchFrom)
      if (idx === -1) break
      matchCount++
      if (matchIndex === -1) matchIndex = idx
      searchFrom = idx + 1
    }

    if (matchCount === 0) {
      // 没找到 — 给出有用的诊断信息
      const firstLine = oldString.split('\n')[0].slice(0, 60)
      throw new Error(
        `未在文件中找到匹配文本。\n` +
        `查找的第一行: "${firstLine}${oldString.split('\n')[0].length > 60 ? '...' : ''}"\n` +
        `文件: ${filePath}\n` +
        `可能原因:\n` +
        `1. 缩进/空白不匹配 — 从 file_read 的结果复制时，去掉行号前缀（"  123|"）\n` +
        `2. 文本被其他工具修改过 — 先 file_read 确认当前内容\n` +
        `3. 换行符差异 — Windows 用 \\r\\n, Unix 用 \\n`,
      )
    }

    if (matchCount > 1 && !replaceAll) {
      throw new Error(
        `old_string 在文件中出现了 ${matchCount} 次，不唯一。\n` +
        `请提供更多上下文让匹配唯一，或设置 replace_all: true 替换所有 ${matchCount} 处。`,
      )
    }

    // ── 执行替换 ──────────────────────────────────
    let newContent: string
    if (replaceAll) {
      newContent = content.split(oldString).join(newString)
    } else {
      newContent = content.slice(0, matchIndex) + newString + content.slice(matchIndex + oldString.length)
    }

    // ── 备份 + 写入 ──────────────────────────────
    // 先跟踪文件改动（事务性：失败时可回滚）
    try { await trackFileEdit(safePath, getCurrentMessageId()) } catch {}
    await backupFile(safePath)
    await writeFile(safePath, newContent, 'utf-8')

    // ── 返回结果 ──────────────────────────────────
    const replacedLines = oldString.split('\n').length
    const newLines = newString.split('\n').length
    const lineDelta = newLines - replacedLines

    if (replaceAll) {
      return `文件已更新: ${filePath}\n替换了 ${matchCount} 处匹配（${replacedLines}→${newLines} 行每处, 总计行变化 ${lineDelta * matchCount}）`
    }
    return `文件已更新: ${filePath}\n替换了 1 处匹配（${replacedLines}→${newLines} 行, 行变化 ${lineDelta >= 0 ? '+' + lineDelta : lineDelta}）`
  },
}
