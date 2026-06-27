// ════════════════════════════════════════════════════════════
// sessionService — 封装 forgemeteor 的 session.ts
// ════════════════════════════════════════════════════════════
import {
  saveSession, loadSession, listSessions, deleteSession,
} from '../core/session.ts'
import type { Message, Plan } from '../core/types.ts'
import type { MemoryDocument } from '../core/types.ts'
import type { Card } from '../tui/state/cards.js'

export interface SessionMeta {
  id: string
  name: string
  updatedAt: number
  createdAt: number      // 创建时间（用于会话列表显示）
  projectPaths: string[] // 涉及的项目路径（最多3个）
  lastPrompt?: string    // 最后一条用户消息（用于会话列表预览）
  projectId?: string     // 稳定项目 ID(供按项目分组)
  cwd?: string           // 会话工作目录
}

export interface SessionData {
  id: string
  name: string
  messages: Message[]
  plan: Plan | null
  memoryDoc: MemoryDocument
  createdAt: number
  updatedAt: number
  projectPaths: string[]
  /** 完整卡片流快照（resume 时直接还原，样式与实时输出一致） */
  cards?: Card[]
}

/** 保存会话 */
export async function saveCurrentSession(
  id: string,
  messages: Message[],
  plan: Plan | null,
  memoryDoc: MemoryDocument,
  customName?: string,
  projectPath?: string,
  cards?: Card[],
): Promise<void> {
  await saveSession(id, messages, plan, memoryDoc, customName, projectPath, cards)
}

/** 加载会话 */
export async function loadSessionById(id: string): Promise<SessionData | null> {
  // core 层 cards 为 unknown[]（不依赖 tui 类型），这里强转为 Card[]
  const data = await loadSession(id)
  if (!data) return null
  return { ...data, cards: data.cards as Card[] | undefined }
}

/** 列出所有会话 */
export async function listAllSessions(): Promise<SessionMeta[]> {
  return await listSessions()
}

/** 删除会话 */
export async function deleteSessionById(id: string): Promise<boolean> {
  return await deleteSession(id)
}
