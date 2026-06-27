// ============================================================
// 服务端 Session 上下文管理 — 内存缓存 + DB 持久化的双层架构
// ============================================================
// 这个模块管理所有活跃会话的"运行时状态"。
//
// 架构: 内存(Map) + 数据库(SQLite) 双层
//   热数据 → 内存 Map (超快，微妙级)
//   冷数据 → SQLite (持久化，毫秒级)
//
// 工作流程:
//   用户发消息 → hydrateSession(id)
//     → 先从内存 Map 找
//     → 内存没有 → 从 SQLite 加载 → 放入内存
//     → 返回上下文
//   AI 回复完 → saveSession(id, ...) → 写入 SQLite
//
// 为什么需要内存缓存？
//   一次对话中 AI 可能调用几十次工具，每次都读 SQLite 太慢。
//   存在内存中，读写都是 O(1)。
// ============================================================
import type { Message, Plan, MemoryDocument } from './types.js'
import { createEmptyMemoryDoc } from './types.js'
import { loadSession } from './session.js'

// ─── SessionContext 数据结构 ─────────────────────────────────

/**
 * 会话上下文 — 一个活跃会话的所有运行时状态
 *
 * 每个 sessionId 对应一个 SessionContext 实例。
 * 保存在内存的 Map<string, SessionContext> 中。
 */
export interface SessionContext {
  // ── 对话数据 ──
  messages: Message[]         // 所有消息（包括 user/assistant/system/tool 消息）
  plan: Plan | null           // 当前计划（如果 AI 生成了计划）
  memoryDoc: MemoryDocument    // 记忆文档（AI 对项目和用户的长期记忆）

  // ── Agent 控制 ──
  abortController: AbortController | null  // 用于中断正在运行的 Agent（用户按停止时触发）
  allowAll: boolean           // 全自动模式：true = 不弹权限弹窗，自动批准所有操作

  // ── LoopCheck 守护模式 ──
  loopCheckActive: boolean    // loopcheck 是否开启
  loopCheckTimer: ReturnType<typeof setInterval> | null  // 定时器句柄
  loopCheckRunning: boolean   // 当前是否正在执行一次检查（防重入）
  _stopOnPause?: (() => void) | null  // 暂停监听器清理函数（防烧钱）

  // ── 权限管理 ──
  pendingPermissions: Map<string, {
    resolve: (approved: boolean) => void  // Promise 的 resolve 函数，用户决定后调用
    toolCall: { id: string; name: string; args: Record<string, unknown> }
  }>
  // pendingPermissions 的工作原理:
  //   1. AI 想执行 bash → onPermission 回调触发
  //   2. 创建 Promise，把 resolve 存入 pendingPermissions
  //   3. 前端弹出权限弹窗
  //   4. 用户点同意 → POST /api/permission → resolve(true)
  //   5. Promise 解除 → AI 继续执行工具
}

// ─── 内存缓存 ────────────────────────────────────────────────

/** 全局会话缓存 — Map<sessionId, SessionContext> */
const sessions = new Map<string, SessionContext>()

/**
 * 获取会话上下文（不存在则创建空的）
 *
 * 这个方法保证"一定会返回一个可用的上下文"。
 * 如果会话是新的 → 创建空上下文
 * 如果会话已存在 → 直接返回
 */
export function getSessionContext(sessionId: string): SessionContext {
  if (!sessions.has(sessionId)) {
    // 创建全新的空上下文
    sessions.set(sessionId, {
      messages: [],
      plan: null,
      memoryDoc: createEmptyMemoryDoc(),  // 空记忆文档
      abortController: null,
      allowAll: false,
      loopCheckActive: false,
      loopCheckTimer: null,
      loopCheckRunning: false,
      pendingPermissions: new Map(),
    })
  }
  return sessions.get(sessionId)!
}

/**
 * 从数据库恢复会话（仅在内存为空时）
 *
 * 这是"懒加载"策略:
 *   - 如果内存中已有消息 → 说明这次运行中已经加载过了，直接用
 *   - 如果内存为空 → 去 SQLite 加载（可能是上次运行留下的）
 *
 * 调用时机: 每次 POST /api/chat 时
 */
export async function hydrateSession(sessionId: string): Promise<SessionContext> {
  const ctx = getSessionContext(sessionId)  // 先从内存取
  // 内存为空 → 尝试从 SQLite 恢复
  if (ctx.messages.length === 0) {
    const saved = await loadSession(sessionId)  // 查 SQLite
    if (saved) {
      ctx.messages = saved.messages
      ctx.plan = saved.plan
      ctx.memoryDoc = saved.memoryDoc
    }
  }
  return ctx
}

/** 删除会话（从内存中移除） */
export function removeSession(sessionId: string): void {
  sessions.delete(sessionId)
}

/**
 * 重置会话 — 清空所有状态，恢复为"新对话"
 *
 * 调用时机: 用户点"新建对话"或"清空上下文"
 */
export function resetSession(sessionId: string): void {
  const ctx = getSessionContext(sessionId)
  ctx.messages = []
  ctx.plan = null
  ctx.memoryDoc = createEmptyMemoryDoc()
  ctx.abortController = null
  ctx.pendingPermissions.clear()
  // 注意: allowAll 不清空，保持用户的模式选择
  // loopCheck 不在这里清，由 stopLoopCheck 显式管理
}
