import {
  clearGraph,
  formatRetrievalForPrompt,
  getGraphStats,
  listNodes,
  retrieveRelevantNodes,
} from '../core/agent/knowledgeGraph.ts'
// ════════════════════════════════════════════════════════════
// commands/memory.ts — /memory 跨会话知识图谱
// ════════════════════════════════════════════════════════════
// 用法：
//   /memory                 显示图谱统计
//   /memory search <词>     搜索节点
//   /memory nodes [type]    列出节点（按类型）
//   /memory clear           清空图谱
//   /memory retrieve <任务> 模拟新会话检索
// ════════════════════════════════════════════════════════════
import type { CommandContext, CommandDef } from './index.ts'

export const memoryCommand: CommandDef = {
  name: 'memory',
  description: '跨会话知识图谱: stats / search / nodes / clear / retrieve',
  aliases: ['kg'],
  handler: (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'stats'

    // /memory → 统计
    if (sub === 'stats' || sub === 'status') {
      const s = getGraphStats()
      const typeLines = Object.entries(s.byType)
        .sort((a, b) => b[1] - a[1])
        .map(([t, c]) => `  ${t}: ${c}`)
        .join('\n')
      ctx.store?.addSystemCard(
        `[memory] 知识图谱统计\n` +
          `  节点: ${s.nodes}\n` +
          `  边:   ${s.edges}\n` +
          `按类型:\n${typeLines || '  (空)'}\n\n` +
          `用法: /memory search <词> | nodes [type] | retrieve <任务> | clear`,
      )
      return
    }

    // /memory search <词>
    if (sub === 'search') {
      const kw = ctx.args.slice(1).join(' ')
      if (!kw) {
        ctx.store?.addErrorCard('用法: /memory search <关键词>')
        return
      }
      const lower = kw.toLowerCase()
      const all = listNodes(undefined, 200)
      const matched = all.filter(
        (n) =>
          n.label.toLowerCase().includes(lower) ||
          n.aliases?.some((a) => a.toLowerCase().includes(lower)),
      )
      if (matched.length === 0) {
        ctx.store?.addSystemCard(`[memory] 没有匹配 "${kw}" 的节点`)
        return
      }
      const lines = matched
        .slice(0, 20)
        .map(
          (n) =>
            `  · ${n.type}：${n.label}${n.description ? ' — ' + n.description : ''}  (hit ${n.hitCount})`,
        )
      ctx.store?.addSystemCard(`[memory] 匹配 ${matched.length} 个节点:\n${lines.join('\n')}`)
      return
    }

    // /memory nodes [type]
    if (sub === 'nodes') {
      const type = ctx.args[1] as any
      const nodes = listNodes(type, 30)
      if (nodes.length === 0) {
        ctx.store?.addSystemCard(`[memory] 没有节点${type ? ` (type=${type})` : ''}`)
        return
      }
      const lines = nodes.map(
        (n) =>
          `  · ${n.type}：${n.label}  (hit ${n.hitCount}, ${new Date(n.lastSeenAt).toLocaleDateString()})`,
      )
      ctx.store?.addSystemCard(`[memory] 节点列表:\n${lines.join('\n')}`)
      return
    }

    // /memory retrieve <任务>
    if (sub === 'retrieve') {
      const task = ctx.args.slice(1).join(' ')
      if (!task) {
        ctx.store?.addErrorCard('用法: /memory retrieve <任务描述>')
        return
      }
      const hits = retrieveRelevantNodes(task, 8)
      if (hits.length === 0) {
        ctx.store?.addSystemCard(`[memory] 没有找到与任务相关的节点`)
        return
      }
      const formatted = formatRetrievalForPrompt(hits)
      ctx.store?.addSystemCard(`[memory] 检索到 ${hits.length} 个相关节点:\n\n${formatted}`)
      return
    }

    // /memory clear
    if (sub === 'clear') {
      clearGraph()
      ctx.store?.addSystemCard(`[memory] 知识图谱已清空`)
      return
    }

    ctx.store?.addSystemCard(
      `用法:\n` +
        `  /memory                统计\n` +
        `  /memory search <词>    搜索节点\n` +
        `  /memory nodes [type]   列出节点\n` +
        `  /memory retrieve <任务> 模拟检索\n` +
        `  /memory clear          清空图谱`,
    )
  },
}
