// ============================================================
// cc/ask_user.ts — 向用户提问以澄清需求
// ============================================================
import type { ToolDef } from '../../types.js'

export const askUserTool: ToolDef = {
  name: 'ask_user',
  description: '向用户提问以澄清需求。支持单选/多选/自由输入。AI 在等待时不浪费 token。',
  parameters: {
    type: 'object',
    properties: {
      question: { type: 'string', description: '问题' },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: '选项列表（不填则自由输入）',
      },
      multi_select: { type: 'boolean', description: '是否允许多选' },
    },
    required: ['question'],
  },
  handler: async (args: Record<string, unknown>) => {
    const question = String(args.question || '')
    const options = Array.isArray(args.options) ? args.options.map(String) : []
    const multi = args.multi_select === true
    return new Promise((resolve) => {
      const handler = (answer: any) => {
        process.off('fm:ask-user-answer' as any, handler)
        resolve(JSON.stringify({ ok: true, answer }))
      }
      process.on('fm:ask-user-answer' as any, handler)
      process.emit('fm:ask-user' as any, { question, options, multi, timestamp: Date.now() })
    })
  },
}
