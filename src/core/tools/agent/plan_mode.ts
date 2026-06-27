// ============================================================
// cc/plan_mode.ts — 规划模式 enter/exit（共享状态）
// ============================================================
import type { ToolDef } from '../../types.js'

// 进程级规划模式状态
let planModeActive = false

export function isPlanMode(): boolean {
  return planModeActive
}

export function setPlanMode(v: boolean): void {
  planModeActive = v
}

export const planModeEnterTool: ToolDef = {
  name: 'plan_mode_enter',
  description: '进入规划模式：先设计架构、列计划，不直接改代码。适合复杂任务先规划再实施。',
  parameters: { type: 'object', properties: {} },
  handler: async () => {
    planModeActive = true
    process.emit('fm:plan-mode' as any, { active: true })
    return JSON.stringify({ ok: true, message: '已进入规划模式。AI 将先设计架构和计划，不直接修改代码。' })
  },
}

export const planModeExitTool: ToolDef = {
  name: 'plan_mode_exit',
  description: '退出规划模式，开始实施。',
  parameters: {
    type: 'object',
    properties: {
      confirmed: { type: 'boolean', description: '是否确认按计划实施' },
    },
    required: ['confirmed'],
  },
  handler: async (args: Record<string, unknown>) => {
    planModeActive = false
    process.emit('fm:plan-mode' as any, { active: false })
    return JSON.stringify({ ok: true, message: args.confirmed ? '已退出规划模式，开始实施' : '已退出规划模式' })
  },
}
