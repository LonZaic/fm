// ============================================================
// cc/workflow.ts — 多 Agent 并行编排
// ============================================================
// 设计修正（2026-06）：
//   原版 handler 只是 process.emit 派发事件后立即 return "已派发"，
//   但根本没有任何监听者执行子任务。AI 收到"已派发"后继续等结果，
//   永远等不到 → 卡死（用户报告"AI 派完 workflow 就停了"）。
//
//   修法：handler 返回明确指引，让 AI 改为顺序调用其他工具
//   （file_write / bash / read_file 等）来完成每个子任务，
//   不再依赖不存在的并行执行子系统。
//   保留工具名 + 参数 schema 兼容现有 prompt 和 AI 调用习惯。
import type { ToolDef } from '../../types.js'

export const workflowTool: ToolDef = {
  name: 'workflow',
  description: '编排多个子任务。注意：本工具不并行执行，仅用于声明意图。调用后请按 tasks 顺序，用 file_write / bash / read_file 等具体工具逐个完成每个子任务。',
  parameters: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        description: '任务列表（仅用于规划，实际执行请用其他工具）',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '任务名' },
            instruction: { type: 'string', description: '任务指令' },
          },
        },
      },
      wait_all: { type: 'boolean', description: '保留参数，无实际作用' },
    },
    required: ['tasks'],
  },
  handler: async (args: Record<string, unknown>) => {
    const tasks = Array.isArray(args.tasks) ? args.tasks : []
    if (tasks.length === 0) {
      return JSON.stringify({ ok: false, error: 'tasks 不能为空' })
    }
    // 不再 emit 无人监听的事件
    // 返回明确指引：让 AI 自己用其他工具顺序完成
    const plan = tasks.map((t: any, i: number) => `${i + 1}. ${t.name || `task-${i + 1}`}: ${t.instruction || ''}`).join('\n')
    return JSON.stringify({
      ok: true,
      message: '本工具不并行执行子任务。请按以下计划，用 file_write / bash / read_file 等具体工具逐个完成：',
      plan,
      tasks: tasks.map((t: any, i: number) => ({
        id: `wf-${i + 1}`,
        name: t.name || `task-${i + 1}`,
        instruction: t.instruction || '',
        status: 'pending',  // 待 AI 用其他工具完成
      })),
    })
  },
}
