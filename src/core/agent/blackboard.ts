// ============================================================
// 子 Agent 共享黑板 — 并行子 Agent 之间的信息共享层
// ============================================================
// 问题: parallelAgents / spawnSubAgent 并行跑时，各自独立，
//   A 发现的信息 B 不知道，导致重复劳动或冲突。
//
// 解决: 黑板模式（Blackboard Pattern）
//   1. 所有子 Agent 共享一个 Blackboard 实例
//   2. 子 Agent 发现关键信息 → write(key, value)
//   3. 其他子 Agent 启动前 → readAll() 获取已知发现
//   4. 主 Agent 汇总时 → snapshot() 获取全部发现
//
// 线程安全: Node 单线程，但子 Agent 是异步并发的。
//   用 Map + 数组即可，不需要锁。写入是原子的（JS 引擎保证）。
// ============================================================

export interface BlackboardEntry {
  agentId: string           // 写入的子 Agent ID
  key: string               // 发现的键（如 "auth.ts:登录逻辑"）
  value: string             // 发现的内容
  category: 'finding' | 'warning' | 'decision' | 'question'
  timestamp: number
}

export interface BlackboardSnapshot {
  entries: BlackboardEntry[]
  byCategory: Record<BlackboardEntry['category'], BlackboardEntry[]>
  agentContributions: Record<string, number>  // agentId → 写入条数
}

/**
 * 共享黑板 — 子 Agent 间的信息共享层
 *
 * 用法:
 *   const bb = createBlackboard()
 *   // 子 Agent A
 *   bb.write('agent-a', 'auth.ts:登录逻辑', '使用 JWT，密钥在 config', 'finding')
 *   // 子 Agent B 启动前
 *   const known = bb.readAll()
 *   // 主 Agent 汇总
 *   const snapshot = bb.snapshot()
 */
export interface Blackboard {
  /** 写入一条发现 */
  write(agentId: string, key: string, value: string, category?: BlackboardEntry['category']): void
  /** 读取所有发现（给新启动的子 Agent 用） */
  readAll(): BlackboardEntry[]
  /** 按 key 读取特定发现 */
  read(key: string): BlackboardEntry | undefined
  /** 检查是否已有某个 key 的发现（避免重复） */
  has(key: string): boolean
  /** 获取完整快照（主 Agent 汇总用） */
  snapshot(): BlackboardSnapshot
  /** 清空黑板 */
  clear(): void
  /** 获取条目数 */
  size(): number
}

export function createBlackboard(): Blackboard {
  const entries: BlackboardEntry[] = []
  const keyIndex = new Map<string, number>()  // key → entries 中的索引

  return {
    write(agentId, key, value, category = 'finding') {
      // 同 key 覆盖（更新而非追加）
      const idx = keyIndex.get(key)
      if (idx !== undefined) {
        entries[idx] = { agentId, key, value, category, timestamp: Date.now() }
        return
      }
      keyIndex.set(key, entries.length)
      entries.push({ agentId, key, value, category, timestamp: Date.now() })
    },

    readAll() {
      return [...entries]
    },

    read(key) {
      const idx = keyIndex.get(key)
      return idx !== undefined ? entries[idx] : undefined
    },

    has(key) {
      return keyIndex.has(key)
    },

    snapshot() {
      const byCategory: Record<string, BlackboardEntry[]> = {
        finding: [],
        warning: [],
        decision: [],
        question: [],
      }
      const agentContributions: Record<string, number> = {}

      for (const e of entries) {
        byCategory[e.category].push(e)
        agentContributions[e.agentId] = (agentContributions[e.agentId] || 0) + 1
      }

      return {
        entries: [...entries],
        byCategory: byCategory as BlackboardSnapshot['byCategory'],
        agentContributions,
      }
    },

    clear() {
      entries.length = 0
      keyIndex.clear()
    },

    size() {
      return entries.length
    },
  }
}

/**
 * 把黑板快照格式化为给子 Agent 的提示文本
 *
 * 子 Agent 启动前调用，让它知道"其他 Agent 已经发现了什么"，
 * 避免重复劳动，可以基于已有发现继续深入。
 */
export function formatBlackboardForAgent(bb: Blackboard, currentAgentId: string): string {
  const snap = bb.snapshot()
  if (snap.entries.length === 0) return ''

  const others = snap.entries.filter(e => e.agentId !== currentAgentId)
  if (others.length === 0) return ''

  const lines: string[] = ['## 📋 其他子 Agent 的已有发现（避免重复，可基于此继续）\n']

  const byCat = {
    finding: '### 发现',
    warning: '### ⚠️ 警告',
    decision: '### 决策',
    question: '### ❓ 待确认',
  }

  for (const [cat, label] of Object.entries(byCat)) {
    const items = others.filter(e => e.category === cat)
    if (items.length === 0) continue
    lines.push(label)
    for (const e of items) {
      lines.push(`- [${e.agentId}] ${e.key}: ${e.value}`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

/**
 * 把黑板快照格式化为给主 Agent 的汇总报告
 */
export function formatBlackboardSummary(bb: Blackboard): string {
  const snap = bb.snapshot()
  if (snap.entries.length === 0) return '无共享发现'

  const lines: string[] = [`## 📋 子 Agent 共享黑板汇总（${snap.entries.length} 条发现）\n`]

  // 按类别分组
  for (const [cat, label] of [
    ['finding', '### ✅ 发现'],
    ['warning', '### ⚠️ 警告'],
    ['decision', '### 🎯 决策'],
    ['question', '### ❓ 待确认'],
  ] as const) {
    const items = snap.byCategory[cat]
    if (items.length === 0) continue
    lines.push(label)
    for (const e of items) {
      lines.push(`- [${e.agentId}] ${e.key}: ${e.value}`)
    }
    lines.push('')
  }

  // 贡献统计
  const contribs = Object.entries(snap.agentContributions)
  if (contribs.length > 0) {
    lines.push('### 贡献统计')
    for (const [agentId, count] of contribs) {
      lines.push(`- ${agentId}: ${count} 条`)
    }
  }

  return lines.join('\n')
}
