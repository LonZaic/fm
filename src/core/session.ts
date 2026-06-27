// ============================================================
// 会话管理 — SQLite 持久化（drizzle ORM + 归一化 schema）
// ============================================================
// 每个"对话"就是一个 Session（会话）。
// 换对话 = 换 sessionId，消息/计划/记忆都跟着 sessionId 走。
//
// 数据存在哪里？
//   ~/.forgemeteor/data.db (SQLite 文件)
//   表: sessions  (id, title, metadata, created_at, updated_at, ...)
//        messages (id, session_id, role, content, cards, cursor, ...)
//        migration(迁移版本记录)
//
// 与旧实现的区别:
//   旧实现把 messages/plan/memoryDoc 全塞进 sessions.data 一个 JSON blob，
//   无法按消息查询、列表预览需解析整个 blob。
//   现在消息独立成表（按 cursor 排序），plan/memoryDoc/projectPaths/lastPrompt
//   收纳进 sessions.metadata(JSON)。API 完全不变，调用方零改动。
//
// 为什么用 SQLite 而不是 JSON 文件？
//   1. 支持并发读写（WAL 模式）
//   2. 支持查询（列出所有会话、按时间排序、按会话取消息）
//   3. 不怕文件损坏（事务保护）
//   4. Bun 自带 SQLite 驱动，零依赖
// ============================================================

import { eq, desc } from 'drizzle-orm'
import { getDb, getRawDb } from '../db/sqlite.js'
import { sessions, messages } from '../db/schema.js'
import type { Message, MessageRole, Plan, MemoryDocument } from './types.js'
import { projectKey } from '../services/project-paths.js'

// ─── 内部数据结构 ──────────────────────────────────────────

/** sessions.metadata 列的 JSON 结构 */
interface SessionMetadata {
  plan: Plan | null
  memoryDoc: MemoryDocument
  projectPaths: string[]
  /** 最后一条有效用户消息预览（会话列表展示用，保存时计算好） */
  lastPrompt?: string
  /**
   * 完整卡片流快照（TUI Card[] 的 JSON）。
   * 保存卡片而非从 messages 重建，保证 resume 时样式与实时输出 100% 一致
   * （边框/工具卡/推理卡/usage/diff 等全部保留）。
   * core 层不依赖 tui 类型，按 unknown[] 透传，由调用方（App）强转为 Card[]。
   */
  cards?: unknown[]
}

/**
 * 会话的完整数据结构（loadSession 的返回类型，保持与旧实现一致）
 */
interface SessionData {
  id: string              // 会话ID
  name: string            // 会话名称
  messages: Message[]     // 所有消息
  plan: Plan | null       // 当前计划
  memoryDoc: MemoryDocument  // 记忆文档
  createdAt: number       // 创建时间
  updatedAt: number       // 最后更新时间
  projectPaths: string[]  // 涉及的项目路径（最多3个，用于会话列表显示）
  projectId?: string      // 稳定项目 ID(供按项目分组)
  cwd?: string            // 会话工作目录
  /** 完整卡片流快照（TUI 层强转为 Card[]；旧会话无此字段） */
  cards?: unknown[]
}

/**
 * 自动生成会话名称
 * 取第一条用户消息的前 40 个字符作为名称
 * 如果还没消息 → 用"会话 + 日期"
 */
function generateSessionName(msgs: Message[]): string {
  const firstUserMsg = msgs.find(m => m.role === 'user')
  if (firstUserMsg) {
    const text = firstUserMsg.content.trim()
    return text.length > 40 ? text.slice(0, 40) + '...' : text
  }
  return `会话 ${new Date().toLocaleString('zh-CN')}`
}

/**
 * 从消息列表提取最后一条有效用户消息作为预览。
 * 跳过系统注入的内部提示（与旧 listSessions 逻辑完全一致）。
 */
function extractLastPrompt(msgs: Message[]): string | undefined {
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === 'user' && typeof msgs[i].content === 'string') {
      const text = msgs[i].content.trim()
      if (!/^\[系统\]|\[自动验证回路\]|^---$|^已暂停|^已恢复/.test(text)) {
        return text.length > 60 ? text.slice(0, 60) + '...' : text
      }
    }
  }
  return undefined
}

/**
 * 把一条 Message 拆成「核心标量列」+「剩余 JSON」。
 * 剩余部分（reasoning/toolCalls/toolResults/usage 及任何运行时附加字段）
 * 全部塞进 cards 列，保证 reload 后与原消息逐字段一致（含 usage 基线）。
 */
function messageToRow(msg: Message, sessionId: string, cursor: number) {
  const { id, role, content, timestamp, ...rest } = msg
  return {
    id,
    sessionId,
    role,
    content,
    cards: JSON.stringify(rest),
    createdAt: timestamp,
    cursor,
  }
}

/** 把一行 messages 记录还原成 Message（核心列 + cards JSON 合并） */
function rowToMessage(row: { id: string; role: string; content: string; cards: string; createdAt: number }): Message {
  let rest: Record<string, unknown> = {}
  try {
    rest = JSON.parse(row.cards) as Record<string, unknown>
  } catch {
    rest = {}
  }
  return {
    id: row.id,
    role: row.role as MessageRole,
    content: row.content,
    timestamp: row.createdAt,
    ...(rest as Partial<Message>),
  } as Message
}

// ─── CRUD 操作 ─────────────────────────────────────────────

/**
 * 保存会话（创建或更新）
 *
 * 在单个事务里:
 *   1. UPSERT sessions 行（title/metadata/updated_at；created_at 仅首次写入）
 *   2. 删除该会话所有旧消息
 *   3. 按 cursor 顺序重新插入消息
 *
 * 调用时机:
 *   - 每次 AI 回复完成后 (chat.ts 的 done 事件)
 *   - 接力完成后
 */
export async function saveSession(
  id: string,
  msgs: Message[],
  plan: Plan | null,
  memoryDoc: MemoryDocument,
  customName?: string,
  projectPath?: string,
  cards?: unknown[],
): Promise<void> {
  const db = await getDb()

  // 先查是否已存在，保留创建时间与历史 projectPaths
  const existing = await loadSession(id)
  let projectPaths: string[] = existing?.projectPaths || []
  if (projectPath) {
    const abs = projectPath
    projectPaths = [abs, ...projectPaths.filter(p => p !== abs)].slice(0, 3)
  }

  const name = customName || generateSessionName(msgs)
  const now = Date.now()
  const createdAt = existing?.createdAt || now
  const metadata: SessionMetadata = {
    plan,
    memoryDoc,
    projectPaths,
    lastPrompt: extractLastPrompt(msgs),
    // 有卡片才存（旧会话/command 路径无 cards，保持 undefined 不污染 metadata）
    ...(cards && cards.length > 0 ? { cards } : {}),
  }

  db.transaction((tx) => {
    // UPSERT 会话行
    // projectId: 由 projectPath(=cwd) 经 projectKey 生成,稳定 ID
    //   供 SessionPicker 按项目分组、/api/projects 过滤会话用
    //   projectPath 为空时回退到当前 cwd,保证每条会话都有归属
    const effectiveProjectPath = projectPath || process.cwd()
    const projectId = projectKey(effectiveProjectPath)
    tx.insert(sessions)
      .values({
        id,
        title: name,
        projectId,
        cwd: effectiveProjectPath,
        metadata: JSON.stringify(metadata),
        createdAt,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: sessions.id,
        set: {
          title: name,
          projectId,
          cwd: effectiveProjectPath,
          metadata: JSON.stringify(metadata),
          updatedAt: now,
        },
      })
      .run()

    // 清空旧消息再整体重写（保证 cursor 顺序与传入数组一致）
    tx.delete(messages).where(eq(messages.sessionId, id)).run()
    if (msgs.length > 0) {
      tx.insert(messages)
        .values(msgs.map((m, i) => messageToRow(m, id, i)))
        .run()
    }
  })
}

/**
 * 加载会话
 *
 * 调用时机:
 *   - 切换到已有会话时 (hydrateSession)
 *   - 保存前检查是否存在 (saveSession)
 *
 * 返回 null 表示会话不存在
 */
export async function loadSession(id: string): Promise<SessionData | null> {
  const db = await getDb()
  const row = db.select().from(sessions).where(eq(sessions.id, id)).get()
  if (!row) return null

  let meta: SessionMetadata
  try {
    meta = JSON.parse(row.metadata) as SessionMetadata
  } catch {
    meta = { plan: null, memoryDoc: {} as MemoryDocument, projectPaths: [] }
  }

  const msgRows = db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, id))
    .orderBy(messages.cursor)
    .all()

  return {
    id: row.id,
    name: row.title,
    messages: msgRows.map(rowToMessage),
    plan: meta.plan ?? null,
    memoryDoc: meta.memoryDoc ?? ({} as MemoryDocument),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    projectPaths: meta.projectPaths ?? [],
    projectId: row.projectId ?? undefined,
    cwd: row.cwd ?? undefined,
    // 卡片快照：旧会话无此字段 → undefined，由 App 回退到 rebuildCardsFromMessages
    cards: meta.cards,
  }
}

/**
 * 列出所有会话（用于侧栏）
 * 按更新时间降序排列，最近聊的排前面
 * 返回 createdAt/projectPaths/lastPrompt/projectId/cwd 用于会话列表显示
 */
export async function listSessions(): Promise<
  {
    id: string
    name: string
    updatedAt: number
    createdAt: number
    projectPaths: string[]
    lastPrompt?: string
    projectId?: string
    cwd?: string
  }[]
> {
  const db = await getDb()
  const rows = db
    .select({
      id: sessions.id,
      name: sessions.title,
      updatedAt: sessions.updatedAt,
      createdAt: sessions.createdAt,
      metadata: sessions.metadata,
      projectId: sessions.projectId,
      cwd: sessions.cwd,
    })
    .from(sessions)
    .orderBy(desc(sessions.updatedAt))
    .all()

  return rows.map((r) => {
    let projectPaths: string[] = []
    let lastPrompt: string | undefined
    try {
      const meta = JSON.parse(r.metadata) as Partial<SessionMetadata>
      projectPaths = meta.projectPaths ?? []
      lastPrompt = meta.lastPrompt
    } catch {
      // metadata 损坏，留空
    }
    return {
      id: r.id,
      name: r.name,
      updatedAt: r.updatedAt,
      createdAt: r.createdAt,
      projectPaths,
      lastPrompt,
      projectId: r.projectId ?? undefined,
      cwd: r.cwd ?? undefined,
    }
  })
}

/**
 * 删除会话
 * 返回 true 表示删除成功，false 表示会话不存在
 * （messages 通过外键 ON DELETE CASCADE 自动清理）
 */
export async function deleteSession(id: string): Promise<boolean> {
  // 用原始驱动拿 changes 计数（drizzle bun-sqlite 的 run() 返回 void）
  const result = getRawDb().run('DELETE FROM sessions WHERE id = ?', [id])
  return result.changes > 0
}
