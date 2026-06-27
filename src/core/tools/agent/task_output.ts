// ============================================================
// cc/task_output.ts — 获取任务输出（已弃用，建议 task_get）
// ============================================================
import type { ToolDef } from '../../types.js'
import { getTask } from './task_store.js'

export const taskOutputTool: ToolDef = {
  name: 'task_output',
  description: '获取任务输出（已弃用，建议用 task_get）。',
  parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  handler: async (args: Record<string, unknown>) => {
    const id = String(args.id || '')
    const t = getTask(id)
    return JSON.stringify({ ok: !!t, output: t?.output ?? '' })
  },
}
