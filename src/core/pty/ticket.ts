// ============================================================
// core/pty/ticket.ts — PTY 票据（权限/生命周期控制）
// ============================================================
// 借鉴 opencode pty/ticket.ts 的设计:
//   - issue(scope)  → 生成一次性票据，有 TTL（60s）
//   - consume(scope, ticket) → 校验票据匹配 scope 且未过期，一次性消费
//
// 用途:
//   bash 工具创建 PTY 后，issue 一张票据给 TUI 层。
//   TUI 要 write/resize PTY 时，必须 consume 票据。
//   防止:
//     1. 过期 PTY 被误操作（TLE 后票据自动失效）
//     2. 跨会话串扰（scope 含 ptyId + cwd，必须匹配）
//     3. 重放攻击（一次性消费，consume 后票据作废）
// ============================================================
import { randomUUID } from 'crypto'

export interface PtyTicketScope {
  ptyId: string
  cwd?: string
}

export interface PtyTicketResult {
  ticket: string
  expiresIn: number // 秒
}

const DEFAULT_TTL_MS = 60_000 // 60 秒
const CLEANUP_INTERVAL_MS = 30_000

interface StoredTicket {
  scope: PtyTicketScope
  expiresAt: number // 毫秒时间戳
}

const tickets = new Map<string, StoredTicket>()

/** 签发一张 PTY 票据 */
export function issue(scope: PtyTicketScope, ttlMs: number = DEFAULT_TTL_MS): PtyTicketResult {
  const ticket = randomUUID()
  tickets.set(ticket, {
    scope,
    expiresAt: Date.now() + ttlMs,
  })
  return {
    ticket,
    expiresIn: Math.max(1, Math.round(ttlMs / 1000)),
  }
}

/** 消费一张 PTY 票据（一次性）。成功返回 true，失败返回 false */
export function consume(scope: PtyTicketScope, ticket: string): boolean {
  const stored = tickets.get(ticket)
  if (!stored) return false

  // 过期检查
  if (Date.now() > stored.expiresAt) {
    tickets.delete(ticket)
    return false
  }

  // scope 匹配检查
  if (stored.scope.ptyId !== scope.ptyId || stored.scope.cwd !== scope.cwd) {
    return false
  }

  // 一次性消费
  tickets.delete(ticket)
  return true
}

/** 查询某 ptyId 是否有有效票据（不消费） */
export function hasValid(ptyId: string): boolean {
  const now = Date.now()
  for (const [, t] of tickets) {
    if (t.scope.ptyId === ptyId && now <= t.expiresAt) return true
  }
  return false
}

/** 清理所有过期票据（定时调用） */
export function cleanupExpired(): number {
  const now = Date.now()
  let removed = 0
  for (const [k, t] of tickets) {
    if (now > t.expiresAt) {
      tickets.delete(k)
      removed++
    }
  }
  return removed
}

/** 仅测试用: 清空所有票据 */
export function _clearForTest(): void {
  tickets.clear()
}

// 定时清理过期票据（unref 避免阻止进程退出）
const cleanupTimer = setInterval(cleanupExpired, CLEANUP_INTERVAL_MS)
cleanupTimer.unref()
