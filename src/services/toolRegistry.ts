// ============================================================
// services/toolRegistry.ts — 工具分组惰性加载
//
// 行业方案（参考 Claude Code / Cursor / Cline）：
//   1. 工具按"场景"分组，每个组有 enable 条件
//   2. 默认只加载 core 组（通用编程必备）
//   3. 项目特征触发：检测到 .ipynb → 启用 notebook 组
//   4. AI 可主动启用：通过 enable_tools 工具按需开启
//   5. 上下文感知：plan 模式禁用写工具，只读
//
// 收益：
//   - tool_defs 体积从 45+ 降到 15（默认），省 ~60% token
//   - AI 选择空间小，决策更准（少选错工具）
//   - 项目无关的工具不污染上下文
// ============================================================
import { existsSync, statSync } from 'fs'
import { join } from 'path'
import { getAllToolDefs, registerTool, getTool } from '../core/tools/index.js'
import type { ToolDef } from '../core/types.js'

// ─── 工具组定义 ───────────────────────────────────────────
export type ToolGroup =
  | 'core'        // 核心编程：bash/file/edit/glob/search/spawn_agent/btw_lookup
  | 'web'         // 联网：web/web_search
  | 'git'         // 版本控制：git/github
  | 'office'      // Office：ppt/word
  | 'media'       // 媒体：video_merge/image_process
  | 'notebook'    // Jupyter：notebook_edit
  | 'wait'        // 等待机制：wait_for_*/cron_*/monitor_*
  | 'agent'       // Agent 内置：plan_mode/worktree/task/push_notification/ask_user
  | 'power'       // 高级：powershell/code_analyze/pdf_convert/weather/time
  | 'lsp'         // LSP：诊断/跳转定义/hover（静态分析）

// 每个组包含哪些工具名
const GROUP_TOOLS: Record<ToolGroup, string[]> = {
  core: ['bash', 'file_read', 'file_write', 'replace_in_file', 'glob', 'search', 'spawn_agent', 'btw_lookup', 'enable_tools'],
  web: ['web', 'web_search'],
  git: ['git', 'github'],
  office: ['ppt_create', 'word_create'],
  media: ['video_merge', 'image_process'],
  notebook: ['notebook_edit'],
  wait: ['wait_for_duration', 'wait_for_command', 'wait_for_file', 'schedule_wakeup',
         'cron_create', 'cron_delete', 'cron_list', 'monitor_start', 'monitor_stop', 'monitor_list'],
  agent: ['workflow', 'skill_call', 'plan_mode_enter', 'plan_mode_exit',
          'worktree_enter', 'worktree_exit',
          'task_create', 'task_update', 'task_get', 'task_list', 'task_stop', 'task_output',
          'push_notification', 'ask_user'],
  power: ['powershell', 'code_analyze', 'pdf_convert', 'weather', 'time'],
  lsp: ['lsp_diagnostics', 'lsp_definition', 'lsp_hover'],
}

// 当前已启用的组
const enabledGroups = new Set<ToolGroup>()

// 已注册但被"软禁用"的工具（保留在 Map 但不返回给 AI）
const softDisabled = new Set<string>()

// ─── 检测项目特征 → 自动启用组 ────────────────────────────
export function detectProjectFeatures(projectRoot: string): ToolGroup[] {
  const groups: ToolGroup[] = []

  // 有 .git → 启用 git 组
  if (existsSync(join(projectRoot, '.git'))) {
    groups.push('git')
  }

  // 有 .ipynb 文件 → 启用 notebook 组
  try {
    const files = require('fs').readdirSync(projectRoot, { recursive: true }) as string[]
    if (files.some(f => String(f).endsWith('.ipynb'))) {
      groups.push('notebook')
    }
  } catch {}

  // package.json 有 office/media 依赖 → 启用对应组
  const pkgPath = join(projectRoot, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(require('fs').readFileSync(pkgPath, 'utf-8'))
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (deps['officegen'] || deps['docx'] || deps['pptxgenjs']) groups.push('office')
      if (deps['sharp'] || deps['fluent-ffmpeg'] || deps['jimp']) groups.push('media')
    } catch {}
  }

  return groups
}

// ─── 启用/禁用工具组 ───────────────────────────────────────
export function enableGroup(group: ToolGroup): void {
  enabledGroups.add(group)
  // 取消这些工具的软禁用
  for (const name of GROUP_TOOLS[group] || []) {
    softDisabled.delete(name)
  }
}

export function disableGroup(group: ToolGroup): void {
  enabledGroups.delete(group)
  // 软禁用这些工具（不返回给 AI，但 handler 仍在）
  for (const name of GROUP_TOOLS[group] || []) {
    softDisabled.add(name)
  }
}

export function isEnabled(group: ToolGroup): boolean {
  return enabledGroups.has(group)
}

export function listEnabledGroups(): ToolGroup[] {
  return Array.from(enabledGroups)
}

// ─── 核心：返回 AI 可见的工具列表 ─────────────────────────
// 只返回已启用组内、且未被软禁用的工具
export function getVisibleToolDefs(): ToolDef[] {
  const all = getAllToolDefs()
  return all.filter(t => !softDisabled.has(t.name))
}

// ─── 初始化：注册所有工具 + 启用默认组 ────────────────────
export function initToolGroups(projectRoot: string): void {
  // 1. 所有工具已经通过 registerTool 注册（在 tools/index.ts 顶部）
  // 2. 默认只启用 core + 项目检测到的组
  enableGroup('core')

  // 项目特征自动启用
  for (const g of detectProjectFeatures(projectRoot)) {
    enableGroup(g)
  }

  // 3. wait/agent/power 默认软禁用（按需启用）
  //    - wait: agent 运行时才需要（由 agentService 启用）
  //    - agent: 用户进入 plan/worktree 模式时启用
  //    - power: 用户主动调用时启用
  disableGroup('wait')
  disableGroup('agent')
  disableGroup('power')

  // 4. office/media/notebook/web/git 若项目没检测到，也软禁用
  if (!isEnabled('git')) disableGroup('git')
  if (!isEnabled('office')) disableGroup('office')
  if (!isEnabled('media')) disableGroup('media')
  if (!isEnabled('notebook')) disableGroup('notebook')
  // web 默认启用（联网是基础能力）
  enableGroup('web')
}

// ─── AI 主动启用工具（通过 enable_tools 工具）─────────────
export function enableTools(groups: ToolGroup[]): string[] {
  const newlyEnabled: string[] = []
  for (const g of groups) {
    if (!enabledGroups.has(g)) {
      enableGroup(g)
      newlyEnabled.push(...GROUP_TOOLS[g] || [])
    }
  }
  return newlyEnabled
}

// ─── 获取分组信息（给 AI 看，让它知道还能启用什么）─────
export function getGroupCatalog(): Array<{ group: ToolGroup; tools: string[]; enabled: boolean }> {
  return (Object.keys(GROUP_TOOLS) as ToolGroup[]).map(g => ({
    group: g,
    tools: GROUP_TOOLS[g],
    enabled: enabledGroups.has(g),
  }))
}
