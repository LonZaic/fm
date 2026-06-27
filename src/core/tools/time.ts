// ============================================================
// time.ts — 时间/时区工具
// ============================================================
import type { ToolDef } from '../types.js'

export const timeTool: ToolDef = {
  name: 'time',
  description: '时区转换、时间计算、获取任意时区的当前时间。支持 IANA 时区名（Asia/Shanghai, America/New_York）。用于跨时区协作、时间计算。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['now', 'convert', 'diff'], description: 'now=获取时间, convert=转换时区, diff=计算时差' },
      timezone: { type: 'string', description: '目标时区，如 Asia/Shanghai、America/New_York' },
      from_timezone: { type: 'string', description: 'convert 模式：源时区' },
      time_str: { type: 'string', description: 'convert 模式：要转换的时间，如 "2024-01-01 12:00"' },
    },
    required: ['action', 'timezone'],
  },
  handler: async (args) => {
    const tz = String(args.timezone || 'UTC')
    const action = String(args.action || 'now')

    if (action === 'now') {
      try {
        const now = new Date()
        const opt: Intl.DateTimeFormatOptions = {
          timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        }
        const formatter = new Intl.DateTimeFormat('zh-CN', opt)
        const parts = formatter.formatToParts(now)
        const map: Record<string, string> = {}
        for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value
        const offset = -now.getTimezoneOffset() / 60
        return `${tz}: ${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second} (UTC${offset >= 0 ? '+' : ''}${offset})`
      } catch {
        return `不支持的时区: ${tz}`
      }
    }

    if (action === 'convert') {
      try {
        const fromTz = String(args.from_timezone || 'UTC')
        const timeStr = String(args.time_str || new Date().toISOString().slice(0, 16))
        // 简化：解析为 Date 然后格式化到目标时区
        const d = new Date(timeStr)
        if (isNaN(d.getTime())) return `无法解析时间: ${timeStr}`
        const opt: Intl.DateTimeFormatOptions = {
          timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hour12: false,
        }
        const fromOpt = { ...opt, timeZone: fromTz }
        const fromStr = new Intl.DateTimeFormat('zh-CN', fromOpt).format(d)
        const toStr = new Intl.DateTimeFormat('zh-CN', opt).format(d)
        return `${fromTz} ${fromStr} → ${tz} ${toStr}`
      } catch {
        return `转换失败，请检查时区名`
      }
    }

    if (action === 'diff') {
      try {
        // 简化：返回两个时区当前时间差
        const now = new Date()
        const opt: Intl.DateTimeFormatOptions = {
          timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false,
        }
        const targetStr = new Intl.DateTimeFormat('zh-CN', opt).format(now)
        const utcStr = new Intl.DateTimeFormat('zh-CN', { ...opt, timeZone: 'UTC' }).format(now)
        return `UTC ${utcStr} | ${tz} ${targetStr}`
      } catch {
        return `时差计算失败`
      }
    }

    return `未知操作: ${action}`
  },
}
