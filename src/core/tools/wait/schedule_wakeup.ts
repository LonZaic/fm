// ============================================================
// sleep/schedule_wakeup.ts — 安排未来单次唤醒
// ============================================================
import type { ToolDef } from '../../types.js'
import { waitForDuration } from '../../../services/sleepService.js'

export const scheduleWakeupTool: ToolDef = {
  name: 'schedule_wakeup',
  description: '安排一次未来唤醒（动态模式）。到时间后 AI 被唤醒并收到 message。',
  parameters: {
    type: 'object',
    properties: {
      in_seconds: { type: 'number', description: '多少秒后唤醒' },
      message: { type: 'string', description: '唤醒时注入的消息' },
    },
    required: ['in_seconds', 'message'],
  },
  handler: async (args: Record<string, unknown>) => {
    const secs = Math.max(1, Number(args.in_seconds) || 60)
    const message = String(args.message || '定时唤醒')
    waitForDuration(secs, message)
    return JSON.stringify({
      ok: true,
      message: `已安排 ${secs} 秒后唤醒`,
    })
  },
}
