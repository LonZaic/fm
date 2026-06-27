// ============================================================
// MCP 扩展示例: Base64 编解码
// ============================================================

import type { ToolDef } from '../../types.js'

export const tool: ToolDef = {
  name: 'mcp_base64',
  description: `Base64 编码和解码工具。

使用场景:
- 处理配置文件中的 base64 字符串
- 编码小片段文本
- 调试 API 返回的 base64 数据`,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['encode', 'decode'],
        description: '操作类型: encode=编码, decode=解码',
      },
      text: {
        type: 'string',
        description: '要编码或解码的字符串',
      },
    },
    required: ['action', 'text'],
  },
  handler: async (args) => {
    const action = String(args.action || '')
    const text = String(args.text || '')

    if (!action || !text) return '错误: 缺少 action 或 text 参数'

    try {
      if (action === 'encode') {
        return Buffer.from(text, 'utf-8').toString('base64')
      }
      if (action === 'decode') {
        return Buffer.from(text, 'base64').toString('utf-8')
      }
      return `错误: 未知 action: ${action}`
    } catch (e: any) {
      return `错误: ${e.message}`
    }
  },
}
