// ════════════════════════════════════════════════════════════
// useSession — 会话持久化 hook
// ════════════════════════════════════════════════════════════
import { saveCurrentSession, loadSessionById, listAllSessions, deleteSessionById, type SessionData } from '../services/sessionService.ts'
import type { Message, Plan, MemoryDocument } from '../core/types.ts'

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export class SessionManager {
  private currentId: string
  private messages: Message[] = []
  private plan: Plan | null = null
  private memoryDoc: MemoryDocument

  constructor(memoryDoc: MemoryDocument) {
    this.currentId = uid()
    this.memoryDoc = memoryDoc
  }

  getId(): string { return this.currentId }
  getMessages(): Message[] { return this.messages }
  getPlan(): Plan | null { return this.plan }
  getMemoryDoc(): MemoryDocument { return this.memoryDoc }

  addMessage(msg: Message): void { this.messages.push(msg) }
  setMessages(msgs: Message[]): void { this.messages = msgs }
  setPlan(plan: Plan | null): void { this.plan = plan }
  setMemoryDoc(doc: MemoryDocument): void { this.memoryDoc = doc }

  async save(): Promise<void> {
    if (this.messages.length === 0) return
    // 传入当前工作目录作为项目路径（用于会话列表显示）
    await saveCurrentSession(this.currentId, this.messages, this.plan, this.memoryDoc, undefined, process.cwd())
  }

  async load(id: string): Promise<boolean> {
    const data: SessionData | null = await loadSessionById(id)
    if (!data) return false
    this.currentId = id
    this.messages = data.messages
    this.plan = data.plan
    this.memoryDoc = data.memoryDoc
    return true
  }

  newSession(): void {
    this.currentId = uid()
    this.messages = []
    this.plan = null
  }

  async list(): Promise<Awaited<ReturnType<typeof listAllSessions>>> {
    return await listAllSessions()
  }

  async delete(id: string): Promise<void> {
    await deleteSessionById(id)
    if (id === this.currentId) this.newSession()
  }
}
