// ════════════════════════════════════════════════════════════
// /trace — 可观测性：把最近一轮 trace span 渲染成甘特图
// ════════════════════════════════════════════════════════════
// 命令：
//   /trace            显示最近一轮 trace 的时间线甘特图
//   /trace list       列出所有历史 span（索引 + 名称 + 耗时 + token）
//   /trace <n>        显示第 n 个 span（按 list 的索引）
//   /trace clear      清空 trace 历史
//
// 甘特图：每个 step 一行，按耗时比例画 █ 条，左边是名称右边是耗时
// 让"哪一步最慢"一眼可见。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts'
import type { TraceSpan, TraceStep } from '../core/types.ts'
import {
  getSpanHistory,
  getLastSpan,
  clearTraces,
  getTraceSummary,
} from '../core/agent/tracer.ts'

// ─── 渲染辅助 ────────────────────────────────────────────

const TYPE_ICON: Record<TraceStep['type'], string> = {
  llm_call: '🧠',
  tool_call: '🔧',
  tool_result: '↩️',
  agent_spawn: '🐝',
  relay: '🔁',
  plan: '📋',
  memory: '💾',
}

const TYPE_LABEL: Record<TraceStep['type'], string> = {
  llm_call: 'LLM',
  tool_call: '工具',
  tool_result: '结果',
  agent_spawn: '子Agent',
  relay: '接力',
  plan: '计划',
  memory: '记忆',
}

/** 把毫秒格式化成人类可读（1.2s / 23ms / 2.3min） */
function fmtMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${(ms / 60_000).toFixed(1)}min`
}

/** 把 token 数格式化（1.2k / 23） */
function fmtTok(n: number): string {
  if (n < 1000) return String(n)
  return `${(n / 1000).toFixed(1)}k`
}

/** 按比例画进度条，max 是最大值，width 是最大宽度 */
function bar(value: number, max: number, width = 24): string {
  if (max <= 0) return ''
  const ratio = Math.min(1, value / max)
  const filled = Math.round(ratio * width)
  // 用渐变字符让短条也可见：█▓▒░
  const full = '█'.repeat(filled)
  const tail = filled < width ? '░'.repeat(width - filled) : ''
  return full + tail
}

/** 截断字符串到指定宽度 */
function trunc(s: string, n: number): string {
  if (s.length <= n) return s
  return s.slice(0, n - 1) + '…'
}

/** 从 step.data 提取一个简短标签 */
function stepLabel(step: TraceStep): string {
  const d = step.data
  if (step.type === 'llm_call') return (d.phase as string) || (d.model as string) || 'LLM'
  if (step.type === 'tool_call') return (d.toolName as string) || 'tool'
  if (step.type === 'tool_result') return `result:${(d.toolName as string) || ''}`
  if (step.type === 'agent_spawn') return (d.task as string) || 'spawn'
  if (step.type === 'relay') return 'relay'
  if (step.type === 'plan') return (d.title as string) || 'plan'
  if (step.type === 'memory') return (d.action as string) || 'memory'
  return step.type
}

/** 渲染单个 span 为甘特图文本 */
function renderGantt(span: TraceSpan): string {
  const start = span.startedAt
  const end = span.endedAt ?? span.startedAt
  const totalDur = Math.max(1, end - start)

  // 步骤按时间排序
  const steps = [...span.steps].sort((a, b) => a.timestamp - b.timestamp)
  if (steps.length === 0) {
    return `Span "${span.name}" 无步骤`
  }

  // 找最长 step（条形图基准）
  const maxStepDur = Math.max(1, ...steps.map(s => s.durationMs || 1))

  // 表头
  const header =
    `📋 Trace: ${span.name}\n` +
    `   总耗时 ${fmtMs(totalDur)} · ${steps.length} 步 · ${fmtTok(span.totalTokens)} tokens\n` +
    `   ${new Date(start).toLocaleTimeString()} → ${new Date(end).toLocaleTimeString()}\n`

  // 每行：偏移 | 图标 标签 | 进度条 | 耗时 | token
  const rows = steps.map((s) => {
    const icon = TYPE_ICON[s.type] || '·'
    const label = TYPE_LABEL[s.type] || s.type
    const detail = stepLabel(s)
    const dur = s.durationMs || 0
    const offset = Math.round(((s.timestamp - start) / totalDur) * 10) // 0-10 偏移
    const offsetStr = '·'.repeat(Math.min(10, offset))
    const barStr = bar(dur, maxStepDur, 20)
    const tok = s.tokenCount ? ` ${fmtTok(s.tokenCount)}t` : ''
    const err = s.data.error ? ' ⚠' : ''
    return `  ${offsetStr}${icon} ${label.padEnd(6)} ${trunc(detail, 18).padEnd(18)} ${barStr} ${fmtMs(dur).padStart(7)}${tok}${err}`
  })

  // 类型汇总
  const byType = new Map<string, { count: number; dur: number }>()
  for (const s of steps) {
    const t = s.type
    const e = byType.get(t) || { count: 0, dur: 0 }
    e.count++
    e.dur += s.durationMs || 0
    byType.set(t, e)
  }
  const summary = [...byType.entries()]
    .sort((a, b) => b[1].dur - a[1].dur)
    .map(([t, e]) => `${TYPE_LABEL[t as TraceStep['type']]}:${e.count}×${fmtMs(e.dur)}`)
    .join('  ')

  return header + '\n' + rows.join('\n') + '\n\n  汇总: ' + summary
}

// ─── 命令处理 ────────────────────────────────────────────

export const traceCommand: CommandDef = {
  name: 'trace',
  description: '可视化最近一轮 trace（甘特图，哪步最慢一眼可见）',
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? ''

    // /trace clear
    if (sub === 'clear') {
      clearTraces()
      ctx.store?.addSystemCard('✓ 已清空 trace 历史')
      return
    }

    // /trace list
    if (sub === 'list') {
      const history = getSpanHistory()
      if (history.length === 0) {
        ctx.store?.addSystemCard('暂无 trace 历史（运行一次任务后会有）')
        return
      }
      const lines = history.map((s, i) => {
        const dur = s.endedAt ? fmtMs(s.endedAt - s.startedAt) : '进行中'
        return `  [${i}] ${s.name.padEnd(20)} ${dur.padStart(8)} · ${fmtTok(s.totalTokens)}t · ${s.steps.length}步`
      })
      ctx.store?.addSystemCard(`Trace 历史 (${history.length}):\n${lines.join('\n')}`)
      return
    }

    // /trace summary
    if (sub === 'summary') {
      const sum = getTraceSummary()
      ctx.store?.addSystemCard(
        `Trace 汇总\n` +
        `  spans: ${sum.totalSpans} · steps: ${sum.totalSteps}\n` +
        `  总耗时: ${fmtMs(sum.totalDurationMs)} · 总 tokens: ${fmtTok(sum.totalTokens)}\n` +
        `  LLM 调用: ${sum.llmCalls} · 工具调用: ${sum.toolCalls} · 错误: ${sum.errors}`,
      )
      return
    }

    // /trace <n> — 按索引显示
    if (/^\d+$/.test(sub)) {
      const idx = parseInt(sub, 10)
      const history = getSpanHistory()
      if (idx < 0 || idx >= history.length) {
        ctx.store?.addErrorCard(`索引超出范围（0-${history.length - 1}）`)
        return
      }
      ctx.store?.addSystemCard(renderGantt(history[idx]!))
      return
    }

    // /trace — 默认显示最近一轮
    const last = getLastSpan()
    if (!last) {
      ctx.store?.addSystemCard(
        '暂无 trace 数据\n\n' +
        '运行一次任务后，/trace 会显示该轮的甘特图：\n' +
        '  · 每个步骤一行（LLM调用/工具执行/记忆…）\n' +
        '  · 按耗时比例画 █ 条，哪步最慢一眼可见\n' +
        '  · ⚠ 标记出错步骤\n\n' +
        '用法:\n' +
        '  /trace          最近一轮甘特图\n' +
        '  /trace list     所有历史 span\n' +
        '  /trace <n>      第 n 个 span\n' +
        '  /trace summary  汇总统计\n' +
        '  /trace clear    清空历史',
      )
      return
    }
    ctx.store?.addSystemCard(renderGantt(last))
  },
}
