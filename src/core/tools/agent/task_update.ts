// ============================================================
// cc/task_update.ts — 更新任务状态/详情
// ============================================================
import type { ToolDef } from '../../types.js'
import { getTask, setTask, type TaskItem } from './task_store.js'

export const taskUpdateTool: ToolDef = {
  name: 'task_update',
  description: '更新任务状态/详情。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'failed'] },
      description: { type: 'string' },
      output: { type: 'string', description: '任务输出/结果' },
    },
    required: ['id'],
  },
  handler: async (args: Record<string, unknown>) => {
    const id = String(args.id || '')
    const t = getTask(id)
    if (!t) return JSON.stringify({ ok: false, error: `任务 ${id} 不存在` })
    const updated: TaskItem = {
      ...t,
      status: (args.status as TaskItem['status']) || t.status,
      description: args.description ? String(args.description) : t.description,
      output: args.output ? String(args.output) : t.output,
      updatedAt: Date.now(),
    }
    setTask(id, updated)
    return JSON.stringify({ ok: true, task: updated })
  },
}
