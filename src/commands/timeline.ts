// ════════════════════════════════════════════════════════════
// /timeline — 把整个会话当视频，时间轴节点回溯
// ════════════════════════════════════════════════════════════
// 命令：
//   /timeline          列出对话时间轴（每一轮 = 一个节点）
//   /timeline <序号>   回到第 N 轮对话（截断后续消息）
//   /timeline here     回到最新（撤销之前的回溯）
//
// 设计：把"会话历史"可视化成时间轴，每个节点 = 一轮用户提问+AI回复。
// 选中某个节点 → 把会话截断到那个时刻（类似视频倒带）。
// 文件回滚用 /rewind，/timeline 只管对话历史。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts'
import type { Message } from '../core/types.ts'

/** 一轮对话 = 用户提问 + 紧随其后的 AI 回复 */
interface TimelineTurn {
  index: number          // 1-based 序号
  userMsg: Message       // 用户提问
  aiMsg: Message | null  // AI 回复（可能没有，如刚提问还没回复）
  toolCount: number      // 这轮用了多少工具
  preview: string        // 用户提问预览
}

/** 把扁平 messages 切成"轮" */
function sliceTurns(messages: Message[]): TimelineTurn[] {
  const turns: TimelineTurn[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!
    if (m.role !== 'user') continue
    // 跳过 system 注入的伪 user 消息（如 loopcheck 注入的）
    if (m.id.startsWith('s-')) continue

    // 找紧随其后的 assistant 消息
    let ai: Message | null = null
    let toolCount = 0
    for (let j = i + 1; j < messages.length; j++) {
      const n = messages[j]!
      if (n.role === 'user' && !n.id.startsWith('s-')) break
      if (n.role === 'assistant' && !ai) ai = n
      if (n.role === 'tool') toolCount++
    }
    if (ai?.toolCalls) toolCount = Math.max(toolCount, ai.toolCalls.length)

    turns.push({
      index: turns.length + 1,
      userMsg: m,
      aiMsg: ai,
      toolCount,
      preview: truncate(m.content, 50),
    })
  }
  return turns
}

function truncate(s: string, n: number): string {
  const one = s.replace(/\n/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分前`
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** 渲染时间轴 */
function renderTimeline(turns: TimelineTurn[], currentCut: number | null): string {
  if (turns.length === 0) {
    return '🕰 时间轴为空\n还没有对话，发条消息开始吧'
  }

  const lines: string[] = [`🕰 会话时间轴 · ${turns.length} 轮对话\n`]

  for (const t of turns) {
    const isCut = currentCut === t.index
    const marker = isCut ? '◀ 当前回溯点' : ''
    const time = fmtTime(t.userMsg.timestamp)
    const toolStr = t.toolCount > 0 ? ` · ${t.toolCount} 工具` : ''
    const aiStr = t.aiMsg ? `${truncate(t.aiMsg.content, 40)}` : '⏳ AI 未回复'

    // 时间轴竖线 + 节点
    const node = `${String(t.index).padStart(2)} ●`
    lines.push(`${node}  [${time}]${toolStr}  ${marker}`)
    lines.push(`     👤 ${t.preview}`)
    lines.push(`     🤖 ${aiStr}`)
    lines.push('')
  }

  lines.push('回到某轮: /timeline <序号>')
  lines.push('回到最新: /timeline here')
  return lines.join('\n')
}

export const timelineCommand: CommandDef = {
  name: 'timeline',
  description: '会话时间轴：把对话当视频，回到任意一轮（回溯对话历史）',
  handler: async (ctx: CommandContext) => {
    const messages = ctx.session.getMessages()
    const turns = sliceTurns(messages)
    const arg = ctx.args[0]

    // /timeline here — 回到最新（恢复截断前的完整历史）
    // 注意：截断会丢失后面的消息，"回到最新"需要原始历史，目前简化为不做截断
    if (arg === 'here') {
      ctx.store?.addSystemCard('✓ 当前已是最新对话\n（/timeline 截断后无法恢复被截断的消息，如需完整历史请用 /sessions 切换或重新加载）')
      return
    }

    // /timeline <序号> — 截断到第 N 轮
    if (arg && /^\d+$/.test(arg)) {
      const n = parseInt(arg, 10)
      if (n < 1 || n > turns.length) {
        ctx.store?.addErrorCard(`序号超出范围: ${n}（共 ${turns.length} 轮）`)
        return
      }
      const target = turns[n - 1]!
      // 找到该轮 AI 回复在 messages 中的位置，截断其后
      const cutMsg = target.aiMsg || target.userMsg
      const cutIdx = messages.indexOf(cutMsg)
      if (cutIdx < 0) {
        ctx.store?.addErrorCard('无法定位该轮消息')
        return
      }
      const kept = messages.slice(0, cutIdx + 1)
      const dropped = messages.length - kept.length
      ctx.session.setMessages(kept)
      ctx.store?.addSystemCard(
        `◀ 已回到第 ${n} 轮对话\n` +
        `保留 ${kept.length} 条消息 · 丢弃 ${dropped} 条\n` +
        `节点: ${target.preview}\n\n` +
        `文件回滚用 /rewind back（如需）\n` +
        `注意: 截断不可撤销，如需完整历史用 /sessions 重新加载`,
      )
      return
    }

    // /timeline — 列出时间轴
    ctx.store?.addSystemCard(renderTimeline(turns, null))
  },
}
