// ════════════════════════════════════════════════════════════
// /fork & /merge — 版本化思考：从历史某点分叉，平行探索两种方案
// ════════════════════════════════════════════════════════════
// 命令：
//   /fork                把当前会话从最近一轮分叉，存为草稿，继续探索方案 A
//   /fork <序号>         从第 N 轮分叉（同 /timeline 序号）
//   /fork list           列出所有分叉草稿
//   /fork switch <id>    切换到某个分叉草稿（在两条平行思考线之间切换）
//   /fork drop <id>      删除某个分叉草稿
//   /merge <id>          把指定分叉的最终输出合并回主线（保留分叉的总结）
//
// 设计：版本化思考的精髓是"平行探索"。
//   - 用户问问题，AI 给了方案 A，但用户想试试方案 B 行不行
//   - /fork 把当前历史存成"分叉 A"，主线继续探索方案 B
//   - 两条线互不干扰，可以随时 switch 来回看
//   - /merge <id> 把分叉的总结作为参考合并回主线
//
// 与 /timeline 的区别：
//   /timeline 是"截断历史"（往后退），/fork 是"复制历史"（平行空间）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts'
import type { Message } from '../core/types.ts'
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, unlinkSync } from 'fs'
import { join } from 'path'

const FORK_DIR = join(process.cwd(), '.forgemeteor', 'forks')

interface ForkDraft {
  id: string           // fork-{时间戳}
  createdAt: number
  fromIndex: number    // 从第几轮分叉（1-based）
  preview: string      // 分叉点的用户提问预览
  messages: Message[]  // 分叉时的完整历史快照
  note?: string        // 用户标注（这条分叉在探索什么）
}

// ─── 草稿持久化 ─────────────────────────────────────────

function ensureForkDir(): void {
  if (!existsSync(FORK_DIR)) mkdirSync(FORK_DIR, { recursive: true })
}

function saveFork(draft: ForkDraft): void {
  ensureForkDir()
  writeFileSync(join(FORK_DIR, `${draft.id}.json`), JSON.stringify(draft, null, 2))
}

function loadFork(id: string): ForkDraft | null {
  const p = join(FORK_DIR, `${id}.json`)
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf-8')) as ForkDraft
  } catch {
    return null
  }
}

function listForks(): ForkDraft[] {
  if (!existsSync(FORK_DIR)) return []
  return readdirSync(FORK_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try {
        return JSON.parse(readFileSync(join(FORK_DIR, f), 'utf-8')) as ForkDraft
      } catch {
        return null
      }
    })
    .filter((x): x is ForkDraft => x !== null)
    .sort((a, b) => b.createdAt - a.createdAt)
}

function deleteFork(id: string): boolean {
  const p = join(FORK_DIR, `${id}.json`)
  if (!existsSync(p)) return false
  try { unlinkSync(p); return true } catch { return false }
}

// ─── 复用 /timeline 的轮次切分 ─────────────────────────

function sliceTurns(messages: Message[]): { index: number; userMsg: Message }[] {
  const turns: { index: number; userMsg: Message }[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!
    if (m.role !== 'user') continue
    if (m.id.startsWith('s-')) continue // 跳过系统注入
    turns.push({ index: turns.length + 1, userMsg: m })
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
  return d.toLocaleString()
}

// ─── 命令处理 ─────────────────────────────────────────

export const forkCommand: CommandDef = {
  name: 'fork',
  description: '版本化思考：从历史某点分叉，平行探索两种方案',
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? ''

    // /fork list
    if (sub === 'list' || sub === 'ls') {
      const forks = listForks()
      if (forks.length === 0) {
        ctx.store?.addSystemCard('🌿 暂无分叉草稿\n用 /fork [<序号>] 从某轮对话分叉')
        return
      }
      const rows = forks.map((f, i) => {
        return `  [${i + 1}] ${f.id} · 第${f.fromIndex}轮分叉 · ${fmtTime(f.createdAt)}\n      预览: ${f.preview}${f.note ? `\n      备注: ${f.note}` : ''}`
      }).join('\n')
      ctx.store?.addSystemCard(`🌿 分叉草稿 (${forks.length}):\n${rows}\n\n切换: /fork switch <序号>\n合并: /merge <序号>\n删除: /fork drop <序号>`)
      return
    }

    // /fork switch <序号>
    if (sub === 'switch' && ctx.args[1]) {
      const idx = parseInt(ctx.args[1]!, 10)
      const forks = listForks()
      if (isNaN(idx) || idx < 1 || idx > forks.length) {
        ctx.store?.addErrorCard(`序号无效: ${ctx.args[1]}（共 ${forks.length} 个分叉）`)
        return
      }
      const fork = forks[idx - 1]!
      // 把当前主线存回去（如果用户想再切回来），这里简化为直接替换
      ctx.session.setMessages([...fork.messages])
      ctx.store?.addSystemCard(
        `◀ 已切换到分叉 ${fork.id}\n` +
        `恢复 ${fork.messages.length} 条消息\n` +
        `分叉点: ${fork.preview}\n\n` +
        `注意: 切换前的主线未自动保存，如需保留请先手动 /sessions save`,
      )
      return
    }

    // /fork drop <序号>
    if (sub === 'drop' && ctx.args[1]) {
      const idx = parseInt(ctx.args[1]!, 10)
      const forks = listForks()
      if (isNaN(idx) || idx < 1 || idx > forks.length) {
        ctx.store?.addErrorCard(`序号无效: ${ctx.args[1]}`)
        return
      }
      const fork = forks[idx - 1]!
      deleteFork(fork.id)
      ctx.store?.addSystemCard(`✓ 已删除分叉 ${fork.id}`)
      return
    }

    // /fork <序号> 或 /fork（默认从最后一轮分叉）
    const messages = ctx.session.getMessages()
    const turns = sliceTurns(messages)
    if (turns.length === 0) {
      ctx.store?.addErrorCard('还没有对话，无法分叉')
      return
    }

    let fromIndex = turns.length
    if (sub && /^\d+$/.test(sub)) {
      fromIndex = parseInt(sub, 10)
      if (fromIndex < 1 || fromIndex > turns.length) {
        ctx.store?.addErrorCard(`序号超出范围: ${fromIndex}（共 ${turns.length} 轮）`)
        return
      }
    }

    const targetTurn = turns[fromIndex - 1]!
    // 找到该轮在 messages 中的位置，截取到该轮结束
    const cutIdx = messages.indexOf(targetTurn.userMsg)
    if (cutIdx < 0) {
      ctx.store?.addErrorCard('无法定位分叉点')
      return
    }
    // 找该轮 AI 回复结束位置
    let endIdx = cutIdx
    for (let j = cutIdx + 1; j < messages.length; j++) {
      const n = messages[j]!
      if (n.role === 'user' && !n.id.startsWith('s-')) break
      endIdx = j
    }
    const snapshot = messages.slice(0, endIdx + 1)

    const draft: ForkDraft = {
      id: `fork-${Date.now()}`,
      createdAt: Date.now(),
      fromIndex,
      preview: truncate(targetTurn.userMsg.content, 60),
      messages: snapshot,
    }
    saveFork(draft)

    ctx.store?.addSystemCard(
      `🌿 已从第 ${fromIndex} 轮分叉\n` +
      `草稿 ID: ${draft.id}\n` +
      `快照 ${snapshot.length} 条消息\n` +
      `分叉点: ${draft.preview}\n\n` +
      `现在主线继续探索新方案，分叉已存为草稿。\n` +
      `查看: /fork list · 切换: /fork switch <序号>\n` +
      `合并总结: /merge <序号>`,
    )
  },
}

// ════════════════════════════════════════════════════════════
// /merge — 把分叉草稿的最后一条 AI 回复合并回主线作为参考
// ════════════════════════════════════════════════════════════
export const mergeCommand: CommandDef = {
  name: 'merge',
  description: '把分叉草稿的总结合并回主线（保留平行探索的结果）',
  handler: async (ctx: CommandContext) => {
    const arg = ctx.args[0]
    if (!arg) {
      const forks = listForks()
      if (forks.length === 0) {
        ctx.store?.addErrorCard('暂无分叉草稿可合并\n先用 /fork 创建')
        return
      }
      ctx.store?.addSystemCard(
        `🌿 可合并的分叉 (${forks.length}):\n` +
        forks.map((f, i) => `  [${i + 1}] ${f.id} · ${f.preview}`).join('\n') +
        `\n\n用法: /merge <序号>`,
      )
      return
    }

    const idx = parseInt(arg, 10)
    const forks = listForks()
    if (isNaN(idx) || idx < 1 || idx > forks.length) {
      ctx.store?.addErrorCard(`序号无效: ${arg}（共 ${forks.length} 个分叉）`)
      return
    }

    const fork = forks[idx - 1]!
    // 找分叉草稿里最后一条 assistant 消息作为"分叉总结"
    let lastAi: Message | null = null
    for (let i = fork.messages.length - 1; i >= 0; i--) {
      if (fork.messages[i]!.role === 'assistant') {
        lastAi = fork.messages[i]!
        break
      }
    }
    if (!lastAi) {
      ctx.store?.addErrorCard(`分叉 ${fork.id} 没有 AI 回复可合并`)
      return
    }

    // 把分叉总结作为 system 消息注入主线（标注来源）
    const note: Message = {
      id: `s-forkmerge-${Date.now()}`,
      role: 'system',
      content: `[来自分叉 ${fork.id} 的探索总结]\n\n${lastAi.content}`,
      timestamp: Date.now(),
    }
    ctx.session.addMessage(note)

    ctx.store?.addSystemCard(
      `✓ 已合并分叉 ${fork.id} 的总结\n` +
      `分叉点: ${fork.preview}\n` +
      `总结已作为参考注入主线（system 消息）\n\n` +
      `接下来 AI 在回复时会看到这份分叉总结作为参考。`,
    )
  },
}
