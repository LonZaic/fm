// ============================================================
// MCP 扩展示例: 日期时间工具
// ============================================================

import type { ToolDef } from '../../types.js'

export const tool: ToolDef = {
  name: 'mcp_datetime',
  description: `获取当前日期时间，或进行时间格式化、时区转换、时间差计算。

使用场景:
- 需要知道当前时间戳
- 计算两个日期的间隔
- 把 ISO 时间转成可读格式`,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['now', 'format', 'diff'],
        description: '操作类型: now=当前时间, format=格式化指定时间, diff=计算时间差',
      },
      value: {
        type: 'string',
        description: 'format 时传入 ISO 时间字符串；diff 时传入第二个 ISO 时间字符串',
      },
      timezone: {
        type: 'string',
        description: '时区，例如 "Asia/Shanghai"（仅用于 now/format）',
      },
    },
    required: ['action'],
  },
  handler: async (args) => {
    const action = String(args.action || 'now')

    if (action === 'now') {
      const tz = args.timezone as string | undefined
      const now = new Date()
      return JSON.stringify({
        iso: now.toISOString(),
        local: now.toLocaleString('zh-CN', tz ? { timeZone: tz } : undefined),
        timestamp: now.getTime(),
      }, null, 2)
    }

    if (action === 'format') {
      const value = String(args.value || '')
      if (!value) return '错误: format 需要 value 参数'
      const d = new Date(value)
      if (isNaN(d.getTime())) return '错误: 无效时间格式'
      const tz = args.timezone as string | undefined
      return d.toLocaleString('zh-CN', tz ? { timeZone: tz } : undefined)
    }

    if (action === 'diff') {
      const value = String(args.value || '')
      if (!value) return '错误: diff 需要 value 参数作为第二个时间'
      const d1 = new Date()
      const d2 = new Date(value)
      if (isNaN(d2.getTime())) return '错误: 无效时间格式'
      const diffMs = Math.abs(d2.getTime() - d1.getTime())
      const diffSec = Math.floor(diffMs / 1000)
      const diffMin = Math.floor(diffSec / 60)
      const diffHour = Math.floor(diffMin / 60)
      const diffDay = Math.floor(diffHour / 24)
      return JSON.stringify({
        milliseconds: diffMs,
        seconds: diffSec,
        minutes: diffMin,
        hours: diffHour,
        days: diffDay,
      }, null, 2)
    }

    return `错误: 未知 action: ${action}`
  },
}
