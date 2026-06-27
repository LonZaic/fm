// ════════════════════════════════════════════════════════════
// context-fold.ts — 上下文折叠策略（学自 Reasonix ContextManager）
// ════════════════════════════════════════════════════════════
// 当 prompt tokens 占用上下文窗口的比例上升时，分阶段处理：
//   50% → 正常折叠（保留尾部 20% 预算）
//   70% → 激进折叠（保留尾部 10%）
//   80% → 强制 summary 退出本轮
//   95% → 紧急就地压缩
//
// 折叠 = 把早期消息替换成一条摘要消息，保留近期上下文
// ════════════════════════════════════════════════════════════

import type { Message } from '../core/types.ts'

/** 阈值常量（学自 Reasonix context-manager.ts）*/
export const HISTORY_FOLD_THRESHOLD = 0.5          // 50% 触发正常折叠
export const HISTORY_FOLD_TAIL_FRACTION = 0.2      // 正常折叠保留尾部 20%
export const HISTORY_FOLD_AGGRESSIVE_THRESHOLD = 0.7 // 70% 触发激进折叠
export const HISTORY_FOLD_AGGRESSIVE_TAIL_FRACTION = 0.1
export const FORCE_SUMMARY_THRESHOLD = 0.8         // 80% 强制 summary
export const PREFLIGHT_EMERGENCY_THRESHOLD = 0.95  // 95% 紧急压缩

export interface FoldDecision {
  kind: 'none' | 'fold' | 'aggressive-fold' | 'exit-with-summary' | 'emergency'
  ratio: number
  tailBudget?: number   // 折叠后保留的尾部 token 预算
}

/** 根据当前 prompt tokens / 上下文窗口 决定动作 */
export function decideFold(promptTokens: number, ctxMax: number, alreadyFoldedThisTurn: boolean): FoldDecision {
  const ratio = ctxMax > 0 ? promptTokens / ctxMax : 0
  if (ratio >= PREFLIGHT_EMERGENCY_THRESHOLD) {
    return { kind: 'emergency', ratio }
  }
  if (ratio >= FORCE_SUMMARY_THRESHOLD) {
    return { kind: 'exit-with-summary', ratio }
  }
  if (alreadyFoldedThisTurn) {
    return { kind: 'none', ratio }
  }
  if (ratio >= HISTORY_FOLD_AGGRESSIVE_THRESHOLD) {
    return { kind: 'aggressive-fold', ratio, tailBudget: Math.floor(ctxMax * HISTORY_FOLD_AGGRESSIVE_TAIL_FRACTION) }
  }
  if (ratio >= HISTORY_FOLD_THRESHOLD) {
    return { kind: 'fold', ratio, tailBudget: Math.floor(ctxMax * HISTORY_FOLD_TAIL_FRACTION) }
  }
  return { kind: 'none', ratio }
}

/** 粗估消息的 token 数（4 char ≈ 1 token，CJK 也大致如此）*/
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/** 估算消息列表的总 token */
export function estimateMessagesTokens(messages: { content: string }[]): number {
  return messages.reduce((s, m) => s + estimateTokens(m.content || ''), 0)
}

/**
 * 执行折叠：把早期消息压缩成一条摘要，保留尾部
 * 返回 { messages, folded, summary }
 */
export function foldMessages(
  messages: Message[],
  tailBudgetTokens: number,
  summarize: (oldMessages: Message[]) => Promise<string>,
): Promise<{ messages: Message[]; folded: boolean; summary: string }> {
  if (messages.length <= 4) {
    return Promise.resolve({ messages, folded: false, summary: '' })
  }
  // 从尾部往前累加，直到达到 tailBudget
  let tailTokens = 0
  let cutIdx = messages.length
  for (let i = messages.length - 1; i >= 0; i--) {
    const t = estimateTokens(messages[i]!.content || '')
    if (tailTokens + t > tailBudgetTokens && i < messages.length - 2) {
      cutIdx = i + 1
      break
    }
    tailTokens += t
  }
  if (cutIdx <= 1) {
    return Promise.resolve({ messages, folded: false, summary: '' })
  }
  const oldPart = messages.slice(0, cutIdx)
  const tail = messages.slice(cutIdx)
  return summarize(oldPart).then(summary => ({
    messages: [
      { role: 'system', content: `[历史对话已折叠]\n${summary}` } as Message,
      ...tail,
    ],
    folded: true,
    summary,
  }))
}
