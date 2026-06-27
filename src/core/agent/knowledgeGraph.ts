// ════════════════════════════════════════════════════════════
// core/agent/knowledgeGraph.ts — 跨会话长期记忆图谱
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "把所有会话的 episodic memory 建成知识图谱
//    （节点=概念/文件/决策，边=关系），
//    新会话自动检索相关节点。这是真正的'项目记忆'。"
//
// 设计：
//   - 节点类型：concept / file / decision / pattern / person / module
//   - 边类型：uses / depends_on / decided_in / implements / relates_to
//   - 持久化到 ~/.fm/knowledge-graph.json（结构化 JSON）
//   - 新会话开始时，根据任务描述检索相关节点
//   - 任务结束后，从对话中抽取实体/关系增量更新图谱
//
// 检索策略：
//   1. 关键词匹配节点 label
//   2. 向量化任务描述 → 找最近邻节点
//   3. 子图扩展：找到节点后扩展 1-2 跳邻居
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// ─── 类型 ────────────────────────────────────────────────────

export type NodeType =
  | 'concept' // 概念（如"鉴权"、"流式输出"）
  | 'file' // 文件路径
  | 'decision' // 决策（如"用 SQLite 而非 Postgres"）
  | 'pattern' // 代码模式（如"卡片流式渲染"）
  | 'person' // 用户提到的角色
  | 'module' // 模块/子系统
  | 'tool' // 工具/依赖

export type EdgeType =
  | 'uses' // A uses B
  | 'depends_on' // A depends_on B（依赖）
  | 'decided_in' // A decided_in B（决策来自会话 B）
  | 'implements' // A implements B
  | 'relates_to' // A relates_to B（通用关联）
  | 'part_of' // A part_of B
  | 'alternative_to' // A alternative_to B

export interface KGNode {
  id: string
  type: NodeType
  label: string // 显示名
  aliases?: string[] // 别名（中英文）
  description?: string // 简短描述
  source?: string // 来源（文件路径 / 会话 id）
  firstSeenAt: number // 首次出现时间
  lastSeenAt: number // 最后出现时间
  hitCount: number // 被检索/引用次数
  embedding?: number[] // 可选：节点向量（用 embedding.ts 生成）
}

export interface KGEdge {
  id: string
  from: string // node id
  to: string // node id
  type: EdgeType
  weight: number // 0-1
  source?: string // 来源会话
  createdAt: number
}

export interface KnowledgeGraph {
  version: number
  nodes: Map<string, KGNode>
  edges: Map<string, KGEdge>
  updatedAt: number
}

// ─── 持久化 ──────────────────────────────────────────────────

const FM_DIR = join(homedir(), '.fm')
const GRAPH_FILE = join(FM_DIR, 'knowledge-graph.json')

interface SerializedGraph {
  version: number
  nodes: KGNode[]
  edges: KGEdge[]
  updatedAt: number
}

let cache: KnowledgeGraph | null = null

function loadGraph(): KnowledgeGraph {
  if (cache) return cache
  const empty: KnowledgeGraph = {
    version: 1,
    nodes: new Map(),
    edges: new Map(),
    updatedAt: 0,
  }
  try {
    if (!existsSync(GRAPH_FILE)) {
      cache = empty
      return cache
    }
    const raw = readFileSync(GRAPH_FILE, 'utf-8')
    const data = JSON.parse(raw) as SerializedGraph
    cache = {
      version: data.version || 1,
      nodes: new Map(data.nodes.map((n) => [n.id, n])),
      edges: new Map(data.edges.map((e) => [e.id, e])),
      updatedAt: data.updatedAt || 0,
    }
    return cache
  } catch {
    cache = empty
    return cache
  }
}

function saveGraph(): void {
  if (!cache) return
  try {
    if (!existsSync(FM_DIR)) mkdirSync(FM_DIR, { recursive: true })
    const data: SerializedGraph = {
      version: cache.version,
      nodes: Array.from(cache.nodes.values()),
      edges: Array.from(cache.edges.values()),
      updatedAt: Date.now(),
    }
    writeFileSync(GRAPH_FILE, JSON.stringify(data, null, 2), 'utf-8')
    cache.updatedAt = data.updatedAt
  } catch {
    /* 持久化失败不影响主流程 */
  }
}

// ─── 节点/边管理 ────────────────────────────────────────────

function makeId(label: string, type: NodeType): string {
  return `${type}:${label.toLowerCase().replace(/\s+/g, '_').slice(0, 64)}`
}

/**
 * 添加或更新节点
 * @returns 节点 id
 */
export function upsertNode(
  label: string,
  type: NodeType,
  opts: { aliases?: string[]; description?: string; source?: string } = {},
): string {
  const g = loadGraph()
  const id = makeId(label, type)
  const now = Date.now()
  const existing = g.nodes.get(id)
  if (existing) {
    existing.lastSeenAt = now
    existing.hitCount++
    if (opts.description && !existing.description) existing.description = opts.description
    if (opts.source && !existing.source) existing.source = opts.source
    if (opts.aliases) {
      const set = new Set([...(existing.aliases || []), ...opts.aliases])
      existing.aliases = Array.from(set)
    }
  } else {
    g.nodes.set(id, {
      id,
      type,
      label,
      aliases: opts.aliases,
      description: opts.description,
      source: opts.source,
      firstSeenAt: now,
      lastSeenAt: now,
      hitCount: 1,
    })
  }
  saveGraph()
  return id
}

/**
 * 添加或更新边
 */
export function upsertEdge(
  fromLabel: string,
  fromType: NodeType,
  toLabel: string,
  toType: NodeType,
  type: EdgeType,
  opts: { weight?: number; source?: string } = {},
): string {
  const fromId = upsertNode(fromLabel, fromType)
  const toId = upsertNode(toLabel, toType)
  const edgeId = `${fromId}->${toId}:${type}`
  const g = loadGraph()
  const existing = g.edges.get(edgeId)
  if (existing) {
    existing.weight = Math.max(existing.weight, opts.weight ?? 0.5)
    existing.createdAt = Date.now()
  } else {
    g.edges.set(edgeId, {
      id: edgeId,
      from: fromId,
      to: toId,
      type,
      weight: opts.weight ?? 0.5,
      source: opts.source,
      createdAt: Date.now(),
    })
  }
  saveGraph()
  return edgeId
}

// ─── 检索 ────────────────────────────────────────────────────

export interface RetrievalHit {
  node: KGNode
  score: number
  reason: string
  neighbors: KGNode[] // 1 跳邻居
}

/**
 * 根据任务描述检索相关节点
 * 策略：
 *   1. 关键词匹配 label / aliases
 *   2. 高 hitCount 的节点优先
 *   3. 子图扩展：找到的节点的邻居也算命中
 */
export function retrieveRelevantNodes(task: string, topK = 8): RetrievalHit[] {
  const g = loadGraph()
  if (g.nodes.size === 0) return []

  const lower = task.toLowerCase()
  const hits: RetrievalHit[] = []

  for (const node of g.nodes.values()) {
    let score = 0
    let reason = ''

    // 1. label 精确包含
    if (lower.includes(node.label.toLowerCase())) {
      score += 0.8
      reason = `label "${node.label}" 命中`
    }

    // 2. alias 包含
    if (node.aliases) {
      for (const a of node.aliases) {
        if (lower.includes(a.toLowerCase())) {
          score += 0.6
          reason = reason || `alias "${a}" 命中`
          break
        }
      }
    }

    // 3. source 路径出现在任务描述中
    if (node.source && lower.includes(node.source.toLowerCase())) {
      score += 0.7
      reason = reason || `source "${node.source}" 命中`
    }

    // 4. hitCount 加成（被引用多的节点更可能相关）
    if (score > 0) {
      score += Math.min(0.2, node.hitCount * 0.02)
    }

    if (score > 0) {
      hits.push({ node, score, reason, neighbors: [] })
    }
  }

  // 排序 + 取 topK
  hits.sort((a, b) => b.score - a.score)
  const top = hits.slice(0, topK)

  // 子图扩展：1 跳邻居
  for (const hit of top) {
    const neighbors: KGNode[] = []
    for (const edge of g.edges.values()) {
      if (edge.from === hit.node.id) {
        const n = g.nodes.get(edge.to)
        if (n) neighbors.push(n)
      } else if (edge.to === hit.node.id) {
        const n = g.nodes.get(edge.from)
        if (n) neighbors.push(n)
      }
    }
    hit.neighbors = neighbors.slice(0, 5)
  }

  return top
}

/**
 * 把检索结果格式化为系统提示词片段
 */
export function formatRetrievalForPrompt(hits: RetrievalHit[]): string {
  if (hits.length === 0) return ''
  const lines: string[] = ['## 项目记忆（来自跨会话知识图谱）']
  for (const h of hits.slice(0, 5)) {
    lines.push(
      `- ${h.node.type}：${h.node.label}${h.node.description ? ' — ' + h.node.description : ''}`,
    )
    if (h.neighbors.length > 0) {
      lines.push(`  相关: ${h.neighbors.map((n) => n.label).join(', ')}`)
    }
  }
  return lines.join('\n')
}

// ─── 从会话抽取知识（增量更新）────────────────────────────────

/**
 * 从一段对话内容中抽取实体并更新图谱
 *
 * 简化版规则：
 *   - 文件路径 → file 节点
 *   - "用 X 而不用 Y" → decision 节点 + alternative_to 边
 *   - "X 实现/依赖 Y" → implements/depends_on 边
 *   - 引号包裹的术语 → concept 节点
 */
export function extractFromConversation(
  content: string,
  sessionId: string,
): { nodesAdded: number; edgesAdded: number } {
  let nodesAdded = 0
  let edgesAdded = 0

  // 1. 文件路径 → file 节点
  const filePathRe =
    /(?:src|lib|app|api|components?|utils?|hooks?|services?|core|tui|commands)\/[\w./-]+\.\w+/g
  const files = content.match(filePathRe) || []
  for (const f of new Set(files)) {
    upsertNode(f, 'file', { source: sessionId, description: '会话中提到的文件' })
    nodesAdded++
  }

  // 2. 决策模式："用 X 而不用 Y" / "选择 X 而非 Y"
  const decisionRe =
    /(?:用|选择|采用|决定用)\s+([\w.-]+)\s*(?:而不用|而非|代替|而不是)\s+([\w.-]+)/g
  let m: RegExpExecArray | null
  while ((m = decisionRe.exec(content)) !== null) {
    const chosen = m[1]!
    const rejected = m[2]!
    const decId = upsertNode(`选择 ${chosen}`, 'decision', {
      description: `用 ${chosen} 而不用 ${rejected}`,
      source: sessionId,
    })
    upsertEdge(chosen, 'tool', rejected, 'tool', 'alternative_to', { source: sessionId })
    nodesAdded++
    edgesAdded++
  }

  // 3. 实现关系："X 实现 Y" / "X 依赖 Y"
  const implRe = /([\w.-]+)\s*(?:实现|implements|依赖|depends on|使用|uses)\s+([\w.-]+)/g
  while ((m = implRe.exec(content)) !== null) {
    const a = m[1]!
    const b = m[2]!
    if (a.length < 2 || b.length < 2) continue
    upsertEdge(a, 'module', b, 'concept', 'implements', { source: sessionId })
    edgesAdded++
  }

  // 4. 引号术语 → concept
  const quotedRe = /[「"'"]([^「"'"\n]{2,30})[」"'"]/g
  while ((m = quotedRe.exec(content)) !== null) {
    const term = m[1]!.trim()
    if (term.length < 2) continue
    upsertNode(term, 'concept', { source: sessionId })
    nodesAdded++
  }

  return { nodesAdded, edgesAdded }
}

// ─── 查询/管理 ──────────────────────────────────────────────

export function getGraphStats(): { nodes: number; edges: number; byType: Record<string, number> } {
  const g = loadGraph()
  const byType: Record<string, number> = {}
  for (const n of g.nodes.values()) {
    byType[n.type] = (byType[n.type] || 0) + 1
  }
  return { nodes: g.nodes.size, edges: g.edges.size, byType }
}

export function listNodes(type?: NodeType, limit = 50): KGNode[] {
  const g = loadGraph()
  let arr = Array.from(g.nodes.values())
  if (type) arr = arr.filter((n) => n.type === type)
  return arr.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, limit)
}

export function clearGraph(): void {
  const g = loadGraph()
  g.nodes.clear()
  g.edges.clear()
  saveGraph()
}

/** 测试用：重置缓存 */
export function _resetGraphCache(): void {
  cache = null
}
