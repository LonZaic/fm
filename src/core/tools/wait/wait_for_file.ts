// ============================================================
// sleep/wait_for_file.ts — 等待文件出现/变化后唤醒
// ============================================================
import type { ToolDef } from '../../types.js'
import { waitForFile } from '../../../services/sleepService.js'

export const waitForFileTool: ToolDef = {
  name: 'wait_for_file',
  description: '等待文件出现或变化，触发后自动唤醒 AI。用于等下载完成/等日志生成等场景。',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '文件路径' },
      mode: { type: 'string', enum: ['exists', 'change'], description: 'exists=等文件出现，change=等文件变化' },
      timeout: { type: 'number', description: '超时秒数（默认 300）' },
    },
    required: ['path'],
  },
  handler: async (args: Record<string, unknown>) => {
    const path = String(args.path || '')
    const mode = (args.mode === 'change' ? 'change' : 'exists') as 'exists' | 'change'
    const timeout = Number(args.timeout) || 300
    if (!path) return JSON.stringify({ ok: false, error: 'path 必填' })
    waitForFile(path, mode, timeout)
    return JSON.stringify({
      ok: true,
      message: `等待文件 ${mode === 'exists' ? '出现' : '变化'}: ${path}`,
    })
  },
}
