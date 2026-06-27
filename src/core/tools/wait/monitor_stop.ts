// ============================================================
// sleep/monitor_stop.ts — 停止监控
// ============================================================
import type { ToolDef } from '../../types.js'
import { stopMonitor } from '../../../services/sleepService.js'

export const monitorStopTool: ToolDef = {
  name: 'monitor_stop',
  description: '停止监控',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string' } },
    required: ['id'],
  },
  handler: async (args: Record<string, unknown>) => {
    const id = String(args.id || '')
    const ok = stopMonitor(id)
    return JSON.stringify({ ok, id })
  },
}
