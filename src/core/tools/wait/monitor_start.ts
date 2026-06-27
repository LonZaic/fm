// ============================================================
// sleep/monitor_start.ts — 启动后台流式监控
// ============================================================
import type { ToolDef } from '../../types.js'
import { startMonitor } from '../../../services/sleepService.js'

export const monitorStartTool: ToolDef = {
  name: 'monitor_start',
  description: '启动后台监控，实时流式输出事件（如 tail 日志、命令输出）。每行触发唤醒通知。',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '监控的文件路径或命令' },
      mode: { type: 'string', enum: ['tail', 'command'], description: 'tail=监控文件增长，command=运行命令流式输出' },
    },
    required: ['path', 'mode'],
  },
  handler: async (args: Record<string, unknown>) => {
    const path = String(args.path || '')
    const mode = (args.mode === 'command' ? 'command' : 'tail') as 'tail' | 'command'
    const m = startMonitor(path, mode, mode === 'command' ? path : undefined)
    return JSON.stringify({
      ok: true,
      monitorId: m.id,
      message: `监控已启动 (${mode}): ${path}`,
    })
  },
}
