// ============================================================
// 搜索工具 — 代码搜索（ripgrep / grep）异步版
// ============================================================
import { exec } from 'child_process'
import type { ToolDef } from '../types.js'

export const searchTool: ToolDef = {
  name: 'search',
  description: `在代码库中搜索文本（底层用 ripgrep，不是 grep）。支持完整正则语法。

用途：
- 搜索代码内容、函数定义、字符串等
- 用 glob 参数过滤文件（如 "*.ts" 只搜 TS 文件）
- 默认返回匹配文件路径列表。设置 output_mode: "content" 显示匹配行。
- 多行匹配用 multiline: true
- 正则中的花括号需要转义：\`interface\\{\\}\` 匹配 Go 的 \`interface{}\`

## 搜索策略（帮你快速定位）
- 搜函数定义：\`pattern: "function\\s+函数名"\` 或 \`pattern: "def 函数名"\`
- 搜 import 关系：\`pattern: "from.*模块名|import.*模块名"\`
- 搜类/接口：\`pattern: "class\\s+类名|interface\\s+接口名"\`
- 搜错误处理：\`pattern: "catch|except|\.catch"\`
- 限定文件类型：用 glob 如 \`"*.ts"\`, \`"*.py"\`, \`"*.vue"\`
- 搜多个关键词时在同一轮并行调用 search × N，不要串行
- 不确定在哪个文件时，先不设 glob 全局搜，再缩小范围

切记：绝对不要用 bash grep/rg/findstr 代替此工具。`,
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: '搜索模式（支持正则）' },
      path: { type: 'string', description: '搜索目录，默认当前目录' },
      glob: { type: 'string', description: '文件过滤，如 "*.ts"' },
    },
    required: ['pattern'],
  },
  handler: async (args) => {
    const pattern = args.pattern as string
    const searchPath = (args.path as string) || '.'
    const glob = (args.glob as string) || ''

    const cmdParts = ['rg', '--no-heading', '-n', '--color', 'never']
    if (glob) {
      cmdParts.push('-g', glob)
    }
    cmdParts.push(pattern, searchPath)

    const runCmd = (cmd: string): Promise<string> => new Promise((resolve, reject) => {
      exec(cmd, {
        encoding: 'utf-8',
        timeout: 30000,
        maxBuffer: 10 * 1024 * 1024,
        cwd: process.cwd(),
      }, (err, stdout) => {
        if (err) {
          if ((err as any).code === 1) resolve('')  // rg returns 1 when no matches
          else reject(err)
          return
        }
        resolve(stdout)
      })
    })

    try {
      const output = await runCmd(cmdParts.join(' '))
      const lines = output.trim().split('\n').slice(0, 50)
      if (lines.length > 0 && lines[0] !== '') return lines.join('\n')
    } catch {
      // ripgrep 不可用，降级
    }

    // 降级：findstr (Windows) 或 grep
    try {
      const fallback = process.platform === 'win32'
        ? `findstr /s /i /n "${pattern}" ${searchPath}\\*.ts ${searchPath}\\*.tsx 2>nul`
        : `grep -rn "${pattern}" ${searchPath} 2>/dev/null`
      const output = await runCmd(fallback)
      const lines = output.trim().split('\n').slice(0, 50)
      if (lines.length > 0 && lines[0] !== '') return lines.join('\n')
    } catch {
      // fallback also failed
    }

    return '未找到匹配结果'
  },
}
