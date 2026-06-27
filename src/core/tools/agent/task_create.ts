// ============================================================
// cc/task_create.ts — 创建结构化任务列表
// ============================================================
import type { ToolDef } from '../../types.js'
import { setTask, newTaskId, type TaskItem } from './task_store.js'

export const taskCreateTool: ToolDef = {
  name: 'task_create',
  description: '创建结构化任务列表。用于复杂任务拆解，帮助 AI 跟踪多步骤工作。',
  parameters: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            priority: { type: 'string', enum: ['high', 'medium', 'low'] },
          },
          required: ['title'],
        },
      },
    },
    required: ['tasks'],
  },
  handler: async (args: Record<string, unknown>) => {
    const list = Array.isArray(args.tasks) ? args.tasks : []
    const created: TaskItem[] = []
    for (const t of list) {
      const id = newTaskId()
      const item: TaskItem = {
        id,
        title: String(t.title || ''),
        description: String(t.description || ''),
        status: 'pending',
        priority: (t.priority === 'high' || t.priority === 'low') ? t.priority : 'medium',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      setTask(id, item)
      created.push(item)
    }
    return JSON.stringify({ ok: true, created: created.map(t => ({ id: t.id, title: t.title })) })
  },
}
