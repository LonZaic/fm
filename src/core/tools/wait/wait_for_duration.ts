// ============================================================
// sleep/wait_for_duration.ts — AI 睡眠 N 秒后自动唤醒
// ============================================================
import type { ToolDef } from '../../types.js'
import { waitForDuration } from '../../../services/sleepService.js'

export const waitForDurationTool: ToolDef = {
  name: 'wait_for_duration',
  description: '让 AI 进入睡眠，N 秒后自动唤醒继续。用于轮询检测/监控场景，避免一直循环浪费 token。睡眠期间用户仍可发消息。',
  parameters: {
    type: 'object',
    properties: {
      seconds: { type: 'number', description: '睡眠秒数（1-3600）' },
      reason: { type: 'string', description: '睡眠原因（唤醒时显示）' },
    },
    required: ['seconds'],
  },
  handler: async (args: Record<string, unknown>) => {
    const seconds = Math.min(3600, Math.max(1, Number(args.seconds) || 30))
    const reason = String(args.reason || '定时唤醒')
    waitForDuration(seconds, reason)
    return JSON.stringify({
      ok: true,
      message: `AI 已进入睡眠，${seconds} 秒后自动唤醒。用户在此期间可继续发消息。`,
      sleepSeconds: seconds,
    })
  },
}
