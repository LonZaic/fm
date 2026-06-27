// ============================================================
// services/projectState.ts — 项目状态感知系统
//
// 让 AI 始终知道"我在做什么、做到哪了、试过什么、待办什么"
// 这些信息会自动注入 system prompt，AI 决策更准、不重复造轮子。
//
// 核心字段：
//   - goal         当前目标（用户首条消息提取）
//   - doneSteps    已完成步骤
//   - pendingTodos 待办事项
//   - references   查过的资料（文件/URL/搜索结果摘要）
//   - failures     失败记录（避免重复踩坑）
//   - confirmations 用户确认状态（待确认/已确认/已拒绝）
//   - startedAt    任务开始时间
//   - lastUpdate   最后更新时间
//
// 持久化到 .forgemeteor/project-state.json，跨会话保留。
// ============================================================
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

// ─── 类型 ────────────────────────────────────────────────
export interface Failure {
  id: string
  time: number
  what: string        // 失败了什么
  error: string       // 错误信息
  attempt: number     // 第几次尝试
  resolved?: boolean  // 是否已解决
}

export interface Reference {
  id: string
  time: number
  kind: 'file' | 'url' | 'search' | 'doc'
  source: string      // 文件路径 / URL / 搜索关键词
  summary: string     // 关键信息摘要
}

export interface Todo {
  id: string
  text: string
  status: 'pending' | 'in_progress' | 'done' | 'blocked'
  priority: 'high' | 'medium' | 'low'
  note?: string
}

export interface Confirmation {
  id: string
  question: string
  status: 'pending' | 'approved' | 'rejected'
  answer?: string
  time: number
}

export interface ProjectState {
  goal: string                    // 当前目标
  doneSteps: string[]             // 已完成步骤（时间顺序）
  pendingTodos: Todo[]            // 待办
  references: Reference[]         // 查过的资料
  failures: Failure[]             // 失败记录
  confirmations: Confirmation[]   // 用户确认
  startedAt: number
  lastUpdate: number
  version: number                 // 版本号，每次更新 +1
}

// ─── 持久化路径 ──────────────────────────────────────────
const STATE_DIR = join(process.cwd(), '.forgemeteor')
const STATE_FILE = join(STATE_DIR, 'project-state.json')

// ─── 内存状态 ────────────────────────────────────────────
let state: ProjectState = createEmptyState()
const listeners = new Set<(s: ProjectState) => void>()

function createEmptyState(): ProjectState {
  return {
    goal: '',
    doneSteps: [],
    pendingTodos: [],
    references: [],
    failures: [],
    confirmations: [],
    startedAt: Date.now(),
    lastUpdate: Date.now(),
    version: 0,
  }
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10)
}

// ─── 持久化 ──────────────────────────────────────────────
export function loadProjectState(): ProjectState {
  try {
    if (existsSync(STATE_FILE)) {
      const raw = readFileSync(STATE_FILE, 'utf-8')
      state = { ...createEmptyState(), ...JSON.parse(raw) }
    }
  } catch {
    state = createEmptyState()
  }
  return state
}

export function saveProjectState(): void {
  try {
    if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true })
    state.lastUpdate = Date.now()
    state.version++
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8')
    notify()
  } catch {}
}

function notify(): void {
  for (const fn of listeners) {
    try { fn(state) } catch {}
  }
}

export function onStateChange(fn: (s: ProjectState) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getProjectState(): ProjectState {
  return state
}

// ─── 操作 API ────────────────────────────────────────────

/** 设置当前目标（每次新对话开始时提取） */
export function setGoal(goal: string): void {
  state.goal = goal
  if (state.doneSteps.length === 0 && state.pendingTodos.length === 0) {
    state.startedAt = Date.now()
  }
  saveProjectState()
}

/** 添加已完成步骤 */
export function addDoneStep(step: string): void {
  if (!state.doneSteps.includes(step)) {
    state.doneSteps.push(step)
    saveProjectState()
  }
}

/** 添加/更新待办 */
export function addTodo(text: string, priority: Todo['priority'] = 'medium'): string {
  const id = uid()
  state.pendingTodos.push({ id, text, status: 'pending', priority })
  saveProjectState()
  return id
}

export function updateTodo(id: string, patch: Partial<Todo>): void {
  const t = state.pendingTodos.find(t => t.id === id)
  if (t) {
    Object.assign(t, patch)
    saveProjectState()
  }
}

/** 完成待办（移到 doneSteps） */
export function completeTodo(id: string): void {
  const idx = state.pendingTodos.findIndex(t => t.id === id)
  if (idx >= 0) {
    const t = state.pendingTodos[idx]!
    state.doneSteps.push(t.text)
    state.pendingTodos.splice(idx, 1)
    saveProjectState()
  }
}

/** 添加查过的资料 */
export function addReference(kind: Reference['kind'], source: string, summary: string): string {
  // 去重：同源资料更新摘要
  const existing = state.references.find(r => r.source === source)
  if (existing) {
    existing.summary = summary
    existing.time = Date.now()
    saveProjectState()
    return existing.id
  }
  const id = uid()
  state.references.push({ id, time: Date.now(), kind, source, summary })
  saveProjectState()
  return id
}

/** 记录失败 */
export function recordFailure(what: string, error: string): string {
  // 同类失败累加 attempt
  const existing = state.failures.find(f => f.what === what && !f.resolved)
  if (existing) {
    existing.attempt++
    existing.error = error
    existing.time = Date.now()
    saveProjectState()
    return existing.id
  }
  const id = uid()
  state.failures.push({ id, time: Date.now(), what, error, attempt: 1 })
  saveProjectState()
  return id
}

/** 标记失败已解决 */
export function resolveFailure(id: string): void {
  const f = state.failures.find(f => f.id === id)
  if (f) {
    f.resolved = true
    saveProjectState()
  }
}

/** 添加确认请求 */
export function addConfirmation(question: string): string {
  const id = uid()
  state.confirmations.push({ id, question, status: 'pending', time: Date.now() })
  saveProjectState()
  return id
}

export function resolveConfirmation(id: string, status: 'approved' | 'rejected', answer?: string): void {
  const c = state.confirmations.find(c => c.id === id)
  if (c) {
    c.status = status
    c.answer = answer
    c.time = Date.now()
    saveProjectState()
  }
}

/** 重置（任务完成/新任务） */
export function resetProjectState(): void {
  state = createEmptyState()
  saveProjectState()
}

// ─── 关键：生成给 AI 看的状态摘要 ────────────────────────
// 注入到 system prompt，让 AI 知道"做到哪了"
export function getStateSummaryForAI(): string {
  const s = state
  if (!s.goal && s.doneSteps.length === 0 && s.pendingTodos.length === 0) {
    return ''  // 没有进行中的任务，不注入
  }

  const lines: string[] = []
  lines.push('═══ 当前项目状态 ═══')

  if (s.goal) {
    lines.push(`🎯 目标: ${s.goal}`)
  }

  if (s.doneSteps.length > 0) {
    lines.push(`\n✅ 已完成 (${s.doneSteps.length}):`)
    s.doneSteps.slice(-10).forEach((step, i) => {
      lines.push(`  ${i + 1}. ${step}`)
    })
  }

  const activeTodos = s.pendingTodos.filter(t => t.status !== 'done')
  if (activeTodos.length > 0) {
    lines.push(`\n📋 待办 (${activeTodos.length}):`)
    activeTodos.forEach(t => {
      const icon = t.status === 'in_progress' ? '🔄' : t.status === 'blocked' ? '🚫' : '⬜'
      const pri = t.priority === 'high' ? '🔴' : t.priority === 'low' ? '🔵' : '🟡'
      lines.push(`  ${icon}${pri} ${t.text}${t.note ? ` (${t.note})` : ''}`)
    })
  }

  if (s.references.length > 0) {
    lines.push(`\n📚 已查资料 (${s.references.length}):`)
    s.references.slice(-5).forEach(r => {
      const icon = r.kind === 'file' ? '📄' : r.kind === 'url' ? '🔗' : r.kind === 'search' ? '🔍' : '📖'
      lines.push(`  ${icon} ${r.source}: ${r.summary.slice(0, 60)}`)
    })
  }

  const unresolvedFailures = s.failures.filter(f => !f.resolved)
  if (unresolvedFailures.length > 0) {
    lines.push(`\n⚠️ 失败记录 (${unresolvedFailures.length}):`)
    unresolvedFailures.forEach(f => {
      lines.push(`  ❌ ${f.what} (尝试 ${f.attempt} 次): ${f.error.slice(0, 80)}`)
    })
    lines.push('  → 避免重复同样的方法，换个思路')
  }

  const pendingConfirms = s.confirmations.filter(c => c.status === 'pending')
  if (pendingConfirms.length > 0) {
    lines.push(`\n❓ 待用户确认 (${pendingConfirms.length}):`)
    pendingConfirms.forEach(c => {
      lines.push(`  ? ${c.question}`)
    })
  }

  const elapsed = Math.round((Date.now() - s.startedAt) / 1000)
  lines.push(`\n⏱ 已用时: ${elapsed}s · 状态版本: v${s.version}`)
  lines.push('═════════════════════')

  return lines.join('\n')
}

// 启动时加载
loadProjectState()
