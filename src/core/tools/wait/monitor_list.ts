// ============================================================
// sleep/monitor_list.ts — 列出运行中的监控
// ============================================================
import type { ToolDef } from '../../types.js'
import { listActiveMonitors } from '../../../services/sleepService.js'

export const monitorListTool: ToolDef = {
  name: 'monitor_list',
  description: '列出所有运行中的监控',
  parameters: { type: 'object', properties: {} },
  handler: async () => {
    return JSON.stringify({ ok: true, monitors: listActiveMonitors() })
  },
}
