// ============================================================
// cc/skill_call.ts — 调用已安装的 Skill
// ============================================================
import type { ToolDef } from '../../types.js'

export const skillCallTool: ToolDef = {
  name: 'skill_call',
  description: '调用已安装的 Skill（方法论）。Skill 是预置的工作流模板，如 code-review、deep-research。',
  parameters: {
    type: 'object',
    properties: {
      skill_id: { type: 'string', description: 'Skill ID' },
      input: { type: 'string', description: '传给 Skill 的输入' },
    },
    required: ['skill_id', 'input'],
  },
  handler: async (args: Record<string, unknown>) => {
    const skillId = String(args.skill_id || '')
    const input = String(args.input || '')
    if (!skillId) return JSON.stringify({ ok: false, error: 'skill_id 必填' })
    process.emit('fm:skill-call' as any, { skillId, input })
    return JSON.stringify({
      ok: true,
      message: `已触发 Skill: ${skillId}`,
      note: 'Skill 结果会在后续消息中返回',
    })
  },
}
