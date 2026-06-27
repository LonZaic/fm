// ============================================================
// sleep/cron_list.ts — 列出所有定时任务
// ============================================================
import type { ToolDef } from '../../types.js'
import { listCrons } from '../../../services/sleepService.js'

export const cronListTool: ToolDef = {
  name: 'cron_list',
  description: '列出所有定时任务',
  parameters: { type: 'object', properties: {} },
  handler: async () => {
    return JSON.stringify({ ok: true, jobs: listCrons() })
  },
}
