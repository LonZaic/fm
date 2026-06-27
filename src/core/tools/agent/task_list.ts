// ============================================================
// cc/task_list.ts — 列出所有任务
// ============================================================
import type { ToolDef } from '../../types.js'
import { listAllTasks } from './task_store.js'

export const taskListTool: ToolDef = {
  name: 'task_list',
  description: '列出所有任务。',
  parameters: { type: 'object', properties: {} },
  handler: async () => {
    return JSON.stringify({ ok: true, tasks: listAllTasks() })
  },
}
