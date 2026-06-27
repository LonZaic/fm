// ============================================================
// Glob 工具 — 快速文件发现
// 探索代码库的第一步，比 bash ls/dir 快且结果结构化
// ============================================================
import { readdirSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import type { ToolDef } from '../types.js'

const WORKSPACE = process.cwd()

/**
 * 将 glob pattern 转为正则
 * ** → .* , * → [^\\/]*
 * 同时处理 / 和 \ 作为路径分隔符
 */
function globToRegex(pattern: string): RegExp {
  // 核心策略：用 null-byte 占位符保护所有待替换的 glob 符号，
  // 先把路径分隔符归一化，再展开占位符为最终正则，避免交叉污染
  const escaped = pattern
    .replace(/[.+^${}()|[\]]/g, '\\$&')  // 0. 转义正则特殊字符
    .replace(/\*\*[/\\\\]/g, '\x00G\x00')   // 1. **/ 或 **\ → 占位符
    .replace(/\*\*/g, '\x00G\x00')          // 1b. 结尾的 ** 也当 globstar
    .replace(/\*/g, '\x00S\x00')             // 2. * → 占位符（不含 /，不会被步骤3误伤）
    .replace(/[/\\\\]/g, '[/\\\\]')           // 3. / 和 \ → 路径分隔符归一化
    .replace(/\x00G\x00/g, '(.*[/\\\\])?')  // 4. 展开 globstar 占位符
    .replace(/\x00S\x00/g, '[^\\\\/]*')      // 5. 展开单星占位符
  return new RegExp('^' + escaped + '$', 'i')
}

/** 递归扫描目录，匹配 glob pattern */
function scanDir(dir: string, baseDir: string, regex: RegExp, maxResults: number, results: string[], errors: string[]): void {
  if (results.length >= maxResults) return
  try {
    const items = readdirSync(dir)
    for (const name of items) {
      if (results.length >= maxResults) return
      if (name.startsWith('.') || name === 'node_modules' || name === 'dist') continue

      const fullPath = join(dir, name)
      const relPath = relative(baseDir, fullPath)

      try {
        const st = statSync(fullPath)
        if (st.isDirectory()) {
          scanDir(fullPath, baseDir, regex, maxResults, results, errors)
        } else if (st.isFile()) {
          if (regex.test(relPath) || regex.test(name)) {
            results.push(`${relPath} (${formatSize(st.size)})`)
          }
        }
      } catch {
        // 权限问题等跳过
      }
    }
  } catch (e: any) {
    errors.push(`${dir}: ${e.message || e}`)
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

export const globTool: ToolDef = {
  name: 'glob',
  description: `用 glob 模式快速发现文件。返回匹配的文件路径列表（按修改时间排序）。

用途：
- 探索项目结构：\`**/*\` 列出所有文件
- 查找特定类型：\`src/**/*.ts\`, \`**/*.vue\`, \`*.json\`
- 指定目录搜索：用 path 参数限定扫描范围
- 支持 \`**\` 递归匹配任意深度，\`*\` 匹配单层任意文件名

切记：绝对不要用 bash find/ls/dir 代替此工具。这是探索新项目的第一步。

## Glob 探测策略（先探路再深入）
- **新项目第一步**：\`glob("**/*.{ts,js,py,vue}") → 一眼看清项目结构\`
- **找入口文件**：\`glob("**/main.ts"), glob("**/index.ts"), glob("**/app.ts")\` 并行发
- **找配置文件**：\`glob("**/*.{json,yaml,toml,env*}")\`
- **找测试文件**：\`glob("**/*.test.*"), glob("**/*.spec.*")\`
- **限定目录**：用 path 参数如 \`path: "E:/project/src"\` 缩小范围
- **空结果处理**：放宽 pattern（去掉目录限制、用 **/* 替代具体路径）、检查 path 是否存在`,
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Glob 模式。例如: **/*.js, src/**/*.ts, *.json, **/*.vue' },
      path: { type: 'string', description: '可选。要扫描的根目录。支持绝对路径如 E:\\614，或相对路径。不指定则扫描当前工作目录。' },
    },
    required: ['pattern'],
  },
  handler: async (args) => {
    const pattern = args.pattern as string
    if (!pattern) return '错误: 缺少 pattern 参数。例如: {"pattern": "**/*.ts"}'

    // 支持自定义扫描根目录
    let rootDir = WORKSPACE
    if (args.path) {
      const p = args.path as string
      // Windows 绝对路径如 E:\614 或 C:\xxx
      if (/^[A-Za-z]:[/\\]/.test(p)) {
        rootDir = p
      } else if (p.startsWith('/') || p.startsWith('\\')) {
        rootDir = p
      } else {
        rootDir = resolve(WORKSPACE, p)
      }
      // 验证目录存在
      try {
        const st = statSync(rootDir)
        if (!st.isDirectory()) {
          return `错误: "${rootDir}" 不是目录`
        }
      } catch {
        return `错误: 目录 "${rootDir}" 不存在或无法访问`
      }
    }

    const regex = globToRegex(pattern)
    const results: string[] = []
    const errors: string[] = []
    scanDir(rootDir, rootDir, regex, 200, results, errors)

    if (results.length === 0) {
      const errDetail = errors.length > 0 ? `\n扫描错误: ${errors.slice(0, 3).join('; ')}` : ''
      return `在 "${rootDir}" 中未找到匹配 "${pattern}" 的文件${errDetail}`
    }

    // 排序: 按路径
    results.sort()

    return `在 "${rootDir}" 中找到 ${results.length} 个匹配 "${pattern}" 的文件:\n${results.join('\n')}${results.length >= 200 ? '\n... (结果截断至200条)' : ''}`
  },
}
