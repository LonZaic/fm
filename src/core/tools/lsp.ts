// ════════════════════════════════════════════════════════════
// core/tools/lsp.ts — LSP 工具集（给 AI 用的）
// ════════════════════════════════════════════════════════════
// 让 AI 能调用 LSP 拿到：
//   - 文件诊断（error/warning 列表）
//   - 跳转定义
//   - hover 信息
//
// 优雅降级：LSP 不可用时返回空数组/null，并附说明，不报错
// ════════════════════════════════════════════════════════════
import type { ToolDef } from '../types.js'
import {
  diagnoseFile,
  getDefinition,
  getHover,
  isLSPAvailable,
  formatDiagnostics,
} from '../../services/lsp/lspService.js'

// ─── lsp_diagnostics：拿文件诊断 ─────────────────────────
export const lspDiagnosticsTool: ToolDef = {
  name: 'lsp_diagnostics',
  description:
    '使用 LSP (Language Server) 拿到指定文件的诊断信息（编译错误、警告、lint 提示）。\n' +
    '比 grep 更精确：能检测类型错误、未使用变量、未定义引用等静态分析问题。\n' +
    '适用场景：改完代码后想确认有没有引入新错误；分析陌生文件的健康度。\n' +
    '需要项目已安装 typescript-language-server（npm i -g typescript-language-server）。',
  parameters: {
    type: 'object',
    properties: {
      file: {
        type: 'string',
        description: '要诊断的文件绝对路径或相对当前工作目录的路径',
      },
    },
    required: ['file'],
  },
  handler: async (args) => {
    const file = String(args.file || '').trim()
    if (!file) return '请提供文件路径'

    const available = await isLSPAvailable()
    if (!available) {
      return 'LSP 不可用：typescript-language-server 未安装或启动失败。\n安装: npm i -g typescript-language-server typescript'
    }

    const diags = await diagnoseFile(file)
    if (diags.length === 0) {
      return `✓ ${file} 无诊断（健康）`
    }
    const errCount = diags.filter(d => d.severity === 'error').length
    const warnCount = diags.filter(d => d.severity === 'warning').length
    return `${file} · ${errCount} 错误 · ${warnCount} 警告\n\n${formatDiagnostics(diags)}`
  },
}

// ─── lsp_definition：跳转定义 ──────────────────────────
export const lspDefinitionTool: ToolDef = {
  name: 'lsp_definition',
  description:
    '使用 LSP 查找符号的定义位置（Go to Definition）。\n' +
    '给定文件 + 行列位置，返回符号定义所在的文件和位置。\n' +
    '比 grep 更精确：能区分同名符号在不同作用域的定义。',
  parameters: {
    type: 'object',
    properties: {
      file: { type: 'string', description: '文件路径' },
      line: { type: 'number', description: '行号（1-based）' },
      character: { type: 'number', description: '列号（1-based）' },
    },
    required: ['file', 'line', 'character'],
  },
  handler: async (args) => {
    const file = String(args.file || '').trim()
    const line = Number(args.line) - 1 // 0-based
    const character = Number(args.character) - 1
    if (!file || isNaN(line) || isNaN(character)) {
      return '请提供 file, line, character（line 和 character 都是 1-based）'
    }

    const available = await isLSPAvailable()
    if (!available) {
      return 'LSP 不可用：typescript-language-server 未安装'
    }

    const defs = await getDefinition(file, { line, character })
    if (defs.length === 0) return '未找到定义'
    return defs.map(d => `${d.uri} ${d.range.start.line + 1}:${d.range.start.character + 1}`).join('\n')
  },
}

// ─── lsp_hover：hover 信息 ─────────────────────────────
export const lspHoverTool: ToolDef = {
  name: 'lsp_hover',
  description:
    '使用 LSP 拿到符号的 hover 信息（类型签名、文档、JSDoc）。\n' +
    '给定文件 + 行列位置，返回该处符号的类型/文档。',
  parameters: {
    type: 'object',
    properties: {
      file: { type: 'string', description: '文件路径' },
      line: { type: 'number', description: '行号（1-based）' },
      character: { type: 'number', description: '列号（1-based）' },
    },
    required: ['file', 'line', 'character'],
  },
  handler: async (args) => {
    const file = String(args.file || '').trim()
    const line = Number(args.line) - 1
    const character = Number(args.character) - 1
    if (!file || isNaN(line) || isNaN(character)) {
      return '请提供 file, line, character（line 和 character 都是 1-based）'
    }

    const available = await isLSPAvailable()
    if (!available) {
      return 'LSP 不可用：typescript-language-server 未安装'
    }

    const hover = await getHover(file, { line, character })
    if (!hover) return '无 hover 信息'
    return hover.contents
  },
}

// ─── 导出工具集 ────────────────────────────────────────
export const allLspTools: ToolDef[] = [
  lspDiagnosticsTool,
  lspDefinitionTool,
  lspHoverTool,
]
