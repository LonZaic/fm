// ============================================================
// sleep/wait_for_command.ts — 后台命令完成后唤醒 AI
// ============================================================
import type { ToolDef } from '../../types.js'
import { waitForCommand } from '../../../services/sleepService.js'

export const waitForCommandTool: ToolDef = {
  name: 'wait_for_command',
  description: '后台运行命令，命令完成后自动唤醒 AI 并返回 stdout/stderr。用于长时间任务（构建/测试/下载/虚拟机启动等）。睡眠期间用户可发消息。',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: '要后台运行的命令' },
      cwd: { type: 'string', description: '工作目录（默认当前）' },
      timeout: { type: 'number', description: '超时秒数（默认 600）' },
    },
    required: ['command'],
  },
  handler: async (args: Record<string, unknown>) => {
    const command = String(args.command || '')
    const cwd = String(args.cwd || process.cwd())
    const timeout = Number(args.timeout) || 600
    if (!command) return JSON.stringify({ ok: false, error: 'command 必填' })
    waitForCommand(command, cwd, timeout)
    return JSON.stringify({
      ok: true,
      message: `后台命令已启动，完成后自动唤醒。命令: ${command}`,
    })
  },
}
