// ============================================================
// tools/enable_tools.ts — AI 主动启用工具组
//
// 让 AI 能按需启用工具组，而非一开始就加载所有工具。
// 例如：AI 检测到要操作 Jupyter → 调 enable_tools(["notebook"])
// ============================================================
import type { ToolDef } from '../types.js'
import { enableTools, getGroupCatalog, type ToolGroup } from '../../services/toolRegistry.js'

export const enableToolsTool: ToolDef = {
  name: 'enable_tools',
  description: '按需启用工具组。默认只加载 core 组（省 token）。需要其他能力时调用此工具。可用组：web/git/office/media/notebook/wait/agent/power/lsp。调一次即可查看当前状态。',
  parameters: {
    type: 'object',
    properties: {
      groups: {
        type: 'array',
        items: {
          type: 'string',
          enum: ['web', 'git', 'office', 'media', 'notebook', 'wait', 'agent', 'power', 'lsp'],
        },
        description: '要启用的工具组（可多选）。留空则只查看当前状态。',
      },
      reason: {
        type: 'string',
        description: '启用原因（如"用户要编辑 Jupyter Notebook"）',
      },
    },
  },
  handler: async (args: Record<string, unknown>) => {
    const groups = (args.groups as string[] | undefined) ?? []
    if (groups.length === 0) {
      // 只查看状态
      const catalog = getGroupCatalog()
      const lines = catalog.map(c =>
        `${c.enabled ? '✓' : '✗'} ${c.group.padEnd(10)} → ${c.tools.join(', ')}`
      )
      return JSON.stringify({
        ok: true,
        message: '当前工具组状态：\n' + lines.join('\n'),
      })
    }

    const valid = groups.filter(g => ['web', 'git', 'office', 'media', 'notebook', 'wait', 'agent', 'power', 'lsp'].includes(g)) as ToolGroup[]
    const newly = enableTools(valid)
    return JSON.stringify({
      ok: true,
      message: newly.length > 0
        ? `已启用工具组: ${valid.join(', ')}\n新增可用工具: ${newly.join(', ')}`
        : `工具组 ${valid.join(', ')} 已是启用状态`,
      enabledGroups: valid,
      newTools: newly,
    })
  },
}
