// ============================================================
// cc/task_stop.ts — 停止任务（标记 failed）
// ============================================================
import type { ToolDef } from '../../types.js'
import { getTask, setTask, type TaskItem } from './task_store.js'

export const taskStopTool: ToolDef = {
  name: 'task_stop',
  description: '停止任务（标记为 failed）。',
  parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  handler: async (args: Record<string, unknown>) => {
    const id = String(args.id || '')
    const t = getTask(id)
    if (!t) return JSON.stringify({ ok: false, error: `任务 ${id} 不存在` })
    const updated: TaskItem = { ...t, status: 'failed', updatedAt: Date.now() }
    setTask(id, updated)
    return JSON.stringify({ ok: true, task: updated })
  },
}
