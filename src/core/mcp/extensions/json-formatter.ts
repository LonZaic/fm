// ============================================================
// MCP 扩展示例: JSON 格式化与校验
// ============================================================

import type { ToolDef } from '../../types.js'

export const tool: ToolDef = {
  name: 'mcp_json_format',
  description: `JSON 格式化、压缩、校验工具。

使用场景:
- 把混乱的 JSON 字符串格式化为可读形式
- 压缩 JSON 减少体积
- 检查 JSON 是否合法并定位错误`,
  parameters: {
    type: 'object',
    properties: {
      json: {
        type: 'string',
        description: 'JSON 字符串',
      },
      action: {
        type: 'string',
        enum: ['format', 'minify', 'validate'],
        description: '操作类型: format=美化, minify=压缩, validate=校验',
      },
    },
    required: ['json', 'action'],
  },
  handler: async (args) => {
    const raw = String(args.json || '')
    const action = String(args.action || 'format')

    if (!raw) return '错误: 缺少 json 参数'

    let parsed: any
    try {
      parsed = JSON.parse(raw)
    } catch (e: any) {
      return `JSON 解析错误: ${e.message}`
    }

    if (action === 'validate') {
      return 'JSON 格式合法'
    }

    if (action === 'minify') {
      return JSON.stringify(parsed)
    }

    return JSON.stringify(parsed, null, 2)
  },
}
