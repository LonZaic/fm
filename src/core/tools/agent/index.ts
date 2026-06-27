// ============================================================
// agent/index.ts — Agent 内置工具集统一导出
// ============================================================
import type { ToolDef } from '../../types.js'
import { notebookEditTool } from './notebook_edit.js'
import { powershellTool } from './powershell.js'
import { workflowTool } from './workflow.js'
import { skillCallTool } from './skill_call.js'
import { planModeEnterTool, planModeExitTool, isPlanMode } from './plan_mode.js'
import { worktreeEnterTool, worktreeExitTool } from './worktree.js'
import { taskCreateTool } from './task_create.js'
import { taskUpdateTool } from './task_update.js'
import { taskGetTool } from './task_get.js'
import { taskListTool } from './task_list.js'
import { taskStopTool } from './task_stop.js'
import { taskOutputTool } from './task_output.js'
import { pushNotificationTool } from './push_notification.js'
import { askUserTool } from './ask_user.js'

export const allAgentTools: ToolDef[] = [
  notebookEditTool,
  powershellTool,
  workflowTool,
  skillCallTool,
  planModeEnterTool,
  planModeExitTool,
  worktreeEnterTool,
  worktreeExitTool,
  taskCreateTool,
  taskUpdateTool,
  taskGetTool,
  taskListTool,
  taskStopTool,
  taskOutputTool,
  pushNotificationTool,
  askUserTool,
]

export { isPlanMode } from './plan_mode.js'
export { onTaskChange } from './task_store.js'
