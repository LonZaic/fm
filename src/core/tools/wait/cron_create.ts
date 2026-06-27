// ============================================================
// sleep/cron_create.ts — 创建持久化定时任务
// ============================================================
import type { ToolDef } from '../../types.js'
import { createCron } from '../../../services/sleepService.js'

export const cronCreateTool: ToolDef = {
  name: 'cron_create',
  description: '创建持久化定时任务（重启后仍有效）。支持固定间隔或单次提醒。',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '任务名' },
      type: { type: 'string', enum: ['interval', 'once'], description: 'interval=循环，once=单次' },
      seconds: { type: 'number', description: 'interval 模式: 每 N 秒' },
      at: { type: 'string', description: 'once 模式: ISO 时间或时间戳' },
      message: { type: 'string', description: '唤醒时注入的消息' },
    },
    required: ['name', 'type', 'message'],
  },
  handler: async (args: Record<string, unknown>) => {
    const name = String(args.name || '')
    const type = args.type === 'once' ? 'once' : 'interval'
    const message = String(args.message || '')
    const schedule: any = { type }
    if (type === 'interval') {
      schedule.seconds = Math.max(1, Number(args.seconds) || 60)
    } else {
      const at = args.at
      if (typeof at === 'string') {
        const t = Date.parse(at)
        schedule.at = isNaN(t) ? Date.now() + 60000 : t
      } else {
        schedule.at = Number(at) || Date.now() + 60000
      }
    }
    const job = createCron(name, schedule, message)
    return JSON.stringify({ ok: true, job })
  },
}
