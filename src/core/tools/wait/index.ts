// ============================================================
// wait/index.ts — 等待/休眠/定时/监控工具集统一导出
// ============================================================
import type { ToolDef } from '../../types.js'
import { waitForDurationTool } from './wait_for_duration.js'
import { waitForCommandTool } from './wait_for_command.js'
import { waitForFileTool } from './wait_for_file.js'
import { scheduleWakeupTool } from './schedule_wakeup.js'
import { cronCreateTool } from './cron_create.js'
import { cronDeleteTool } from './cron_delete.js'
import { cronListTool } from './cron_list.js'
import { monitorStartTool } from './monitor_start.js'
import { monitorStopTool } from './monitor_stop.js'
import { monitorListTool } from './monitor_list.js'

export const allWaitTools: ToolDef[] = [
  waitForDurationTool,
  waitForCommandTool,
  waitForFileTool,
  scheduleWakeupTool,
  cronCreateTool,
  cronDeleteTool,
  cronListTool,
  monitorStartTool,
  monitorStopTool,
  monitorListTool,
]
