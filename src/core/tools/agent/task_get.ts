// ============================================================
// cc/task_get.ts — 获取单个任务详情
// ============================================================
import type { ToolDef } from '../../types.js'
import { getTask } from './task_store.js'

export const taskGetTool: ToolDef = {
  name: 'task_get',
  description: '获取单个任务的详细信息。',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string' } },
    required: ['id'],
  },
  handler: async (args: Record<string, unknown>) => {
    const id = String(args.id || '')
    const t = getTask(id)
    if (!t) return JSON.stringify({ ok: false, error: `任务 ${id} 不存在` })
    return JSON.stringify({ ok: true, task: t })
  },
}
