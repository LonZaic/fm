// ════════════════════════════════════════════════════════════
// commands/compact.ts — /compact 手动压缩对话历史
// ════════════════════════════════════════════════════════════
// 把当前会话的旧消息压缩成结构化摘要，释放上下文窗口。
//
// 用法：
//   /compact              压缩（保留 system + 最近 10 条，更早的压成摘要）
//   /compact auto on      开启自适应：到达阈值自动压缩
//   /compact auto off     关闭自适应
//   /compact auto status  查看自适应状态
//   /compact status       查看当前上下文使用率
//
// 进度条：压缩过程中用 SystemCard 实时显示进度（0%→100%）
// ════════════════════════════════════════════════════════════
import type { CommandContext, CommandDef } from './index.ts'
import { CONTEXT_CONFIG } from '../core/config.ts'
import { shouldCompact } from '../core/context/counter.ts'
import { compactMessages } from '../core/session/compaction.ts'

// ── 自适应开关状态（模块级，跨命令调用保持）──
let autoCompactEnabled = true

/** 查询自适应是否开启（供 App.tsx 的 onContext 检测用） */
export function isAutoCompactEnabled(): boolean {
  return autoCompactEnabled
}

/** 进度条渲染：[████████░░░░] 40% */
function renderBar(percent: number): string {
  const width = 20
  const filled = Math.round((percent / 100) * width)
  const bar = '█'.repeat(filled) + '░'.repeat(width - filled)
  return `[${bar}] ${Math.floor(percent)}%`
}

/** 用 AI 生成结构化摘要（9 段式）— 已抽到 core/session/compaction.ts,
 *  此处保留空位以避免破坏阅读顺序,实际逻辑见 compactMessages()。 */

/** 主压缩流程: 委托给 core/session/compaction.ts 的 compactMessages() */
async function doCompact(ctx: CommandContext): Promise<void> {
  const store = ctx.store
  if (!store) {
    console.log('store 不可用')
    return
  }

  const messages = ctx.state.messages
  if (messages.length < 10) {
    store.addSystemCard('[compact] 消息太少（<10 条），无需压缩')
    return
  }

  // 进度卡片
  const progressId = store.addSystemCard(`${renderBar(0)} 正在分析对话…`)

  try {
    const result = await compactMessages(messages, {
      keepRecent: 10,
      keepHead: true,
      onProgress: (percent, text) => {
        store.updateCard(progressId, { text: `${renderBar(percent)} ${text}` })
      },
    })

    if (!result.usedAI && result.summary === '') {
      // 消息太少或对话太短,compactMessages 内部已判定无需压缩
      store.finishCard(progressId, { text: '[compact] 对话较短，无需压缩' })
      return
    }

    const removedCount = result.originalCount - result.newCount
    const savedChars = messages.reduce((s, m) => s + (typeof m.content === 'string' ? m.content.length : 0), 0)
      - result.messages.reduce((s, m) => s + (typeof m.content === 'string' ? m.content.length : 0), 0)

    ctx.state.messages = result.messages

    store.updateCard(progressId, { text: `${renderBar(100)} 压缩完成` })
    store.finishCard(progressId, {
      text: `[compact] ✓ 压缩完成\n  · 原消息: ${result.originalCount} 条\n  · 新消息: ${result.newCount} 条\n  · 减少: ${removedCount} 条 / ${savedChars} 字符\n  · 保留最近 ${10} 条 + 首条意图 + 摘要\n  · 摘要方式: ${result.usedAI ? 'AI 结构化' : '本地降级'}\n\n摘要预览:\n${result.summary.slice(0, 400)}${result.summary.length > 400 ? '…' : ''}`,
    })
  } catch (err) {
    store.finishCard(progressId, {
      text: `[compact] ✗ 压缩失败: ${err instanceof Error ? err.message : String(err)}`,
      level: 'error',
    })
  }
}

export const compactCommand: CommandDef = {
  name: 'compact',
  description: '压缩对话历史: 手动压缩 / auto on|off / status',
  aliases: ['cmp'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0]

    // /compact auto on|off|status
    if (sub === 'auto') {
      const mode = ctx.args[1]
      if (mode === 'on') {
        autoCompactEnabled = true
        ctx.store?.addSystemCard('[compact] 自适应压缩已开启（到达阈值自动压缩）')
        return
      }
      if (mode === 'off') {
        autoCompactEnabled = false
        ctx.store?.addSystemCard('[compact] 自适应压缩已关闭')
        return
      }
      if (mode === 'status' || !mode) {
        ctx.store?.addSystemCard(`[compact] 自适应压缩: ${autoCompactEnabled ? '开启' : '关闭'}\n  阈值: ${CONTEXT_CONFIG.compactThreshold ?? 35}%`)
        return
      }
      ctx.store?.addSystemCard('用法: /compact auto on|off|status')
      return
    }

    // /compact status
    if (sub === 'status') {
      const usage = (ctx.state as any).contextUsage ?? 0
      const threshold = CONTEXT_CONFIG.compactThreshold ?? 35
      const willCompact = shouldCompact(usage)
      ctx.store?.addSystemCard(
        `[compact] 状态\n  上下文使用率: ${Math.round(usage)}%\n  压缩阈值: ${threshold}%\n  是否触发: ${willCompact ? '是' : '否'}\n  自适应: ${autoCompactEnabled ? '开启' : '关闭'}\n  消息数: ${ctx.state.messages.length}`,
      )
      return
    }

    // /compact（无参数）→ 执行压缩
    await doCompact(ctx)
  },
}
