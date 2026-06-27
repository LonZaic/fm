// ============================================================
// sleep/cron_delete.ts — 删除定时任务
// ============================================================
import type { ToolDef } from '../../types.js'
import { deleteCron } from '../../../services/sleepService.js'

export const cronDeleteTool: ToolDef = {
  name: 'cron_delete',
  description: '删除定时任务',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string', description: '任务 ID' } },
    required: ['id'],
  },
  handler: async (args: Record<string, unknown>) => {
    const id = String(args.id || '')
    deleteCron(id)
    return JSON.stringify({ ok: true, deleted: id })
  },
}
