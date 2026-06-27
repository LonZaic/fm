// ============================================================
// cc/powershell.ts — Windows PowerShell 执行
// ============================================================
import type { ToolDef } from '../../types.js'
import { execSync } from 'node:child_process'

export const powershellTool: ToolDef = {
  name: 'powershell',
  description: '执行 PowerShell 命令（Windows 专用）。Linux/macOS 不可用。',
  requiresPermission: true,
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'PowerShell 命令' },
      cwd: { type: 'string', description: '工作目录' },
      timeout: { type: 'number', description: '超时秒数（默认 120）' },
    },
    required: ['command'],
  },
  handler: async (args: Record<string, unknown>) => {
    const command = String(args.command || '')
    const cwd = String(args.cwd || process.cwd())
    const timeout = (Number(args.timeout) || 120) * 1000
    if (!command) return JSON.stringify({ ok: false, error: 'command 必填' })
    if (process.platform !== 'win32') {
      return JSON.stringify({ ok: false, error: 'PowerShell 仅 Windows 可用' })
    }
    try {
      const output = execSync(command, {
        cwd,
        encoding: 'utf-8',
        timeout,
        shell: 'powershell.exe',
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      return JSON.stringify({ ok: true, stdout: output, stderr: '', exitCode: 0 })
    } catch (e: any) {
      return JSON.stringify({
        ok: false,
        stdout: e?.stdout ?? '',
        stderr: e?.stderr ?? e?.message ?? String(e),
        exitCode: e?.status ?? 1,
      })
    }
  },
}
