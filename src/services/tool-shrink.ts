// ════════════════════════════════════════════════════════════
// tool-shrink.ts — 工具结果截断（学自 Reasonix loop/shrink.ts）
// ════════════════════════════════════════════════════════════
// 问题：工具返回的结果（如 read_file 读大文件、bash 输出长日志）
//   会把整个上下文撑爆，导致后续每轮都付全价
//
// 解决：按 token 上限截断工具结果，保留头尾，中间用省略号
//   - 按 token 而非 char 截断（CJK 不会被 2x 滑过）
//   - 只截断 tool 角色的消息，不动用户输入
// ════════════════════════════════════════════════════════════

import type { Message, ToolResult } from '../core/types.ts'

/** 默认工具结果最大 token 数 */
export const DEFAULT_MAX_RESULT_TOKENS = 4000

/** 粗估 token 数（4 char ≈ 1 token）*/
function countTokens(s: string): number {
  return Math.ceil(s.length / 4)
}

/** 按 token 上限截断，保留头尾 */
export function truncateForModelByTokens(text: string, maxTokens: number): string {
  if (countTokens(text) <= maxTokens) return text
  // 头部 60%，尾部 30%，中间 10% 用省略号
  const headChars = Math.floor(maxTokens * 0.6 * 4)
  const tailChars = Math.floor(maxTokens * 0.3 * 4)
  const head = text.slice(0, headChars)
  const tail = text.slice(-tailChars)
  const omitted = text.length - headChars - tailChars
  return `${head}\n\n… [已省略 ${omitted} 字符 / ~${Math.ceil(omitted / 4)} tokens] …\n\n${tail}`
}

/** 按 char 上限截断（兼容旧接口）*/
export function truncateForModel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const head = Math.floor(maxChars * 0.6)
  const tail = Math.floor(maxChars * 0.3)
  return `${text.slice(0, head)}\n\n… [已省略 ${text.length - head - tail} 字符] …\n\n${text.slice(-tail)}`
}

export interface ShrinkResult {
  messages: Message[]
  healedCount: number
  tokensSaved: number
}

/** 截断消息列表中过长的 tool 角色消息 */
export function shrinkOversizedToolResults(
  messages: Message[],
  maxTokens: number = DEFAULT_MAX_RESULT_TOKENS,
): ShrinkResult {
  let healedCount = 0
  let tokensSaved = 0
  const out = messages.map(msg => {
    if (msg.role !== 'tool') return msg
    const content = typeof msg.content === 'string' ? msg.content : ''
    if (content.length <= maxTokens * 4) return msg // 快速路径
    const before = countTokens(content)
    if (before <= maxTokens) return msg
    const truncated = truncateForModelByTokens(content, maxTokens)
    const after = countTokens(truncated)
    healedCount += 1
    tokensSaved += Math.max(0, before - after)
    return { ...msg, content: truncated }
  })
  return { messages: out, healedCount, tokensSaved }
}

/** 截断单个 ToolResult 的 output */
export function shrinkToolResult(
  result: ToolResult,
  maxTokens: number = DEFAULT_MAX_RESULT_TOKENS,
): { result: ToolResult; tokensSaved: number; shrunk: boolean } {
  const output = typeof result.output === 'string' ? result.output : JSON.stringify(result.output ?? '')
  if (output.length <= maxTokens * 4) {
    return { result, tokensSaved: 0, shrunk: false }
  }
  const before = countTokens(output)
  if (before <= maxTokens) {
    return { result, tokensSaved: 0, shrunk: false }
  }
  const truncated = truncateForModelByTokens(output, maxTokens)
  const after = countTokens(truncated)
  return {
    result: { ...result, output: truncated },
    tokensSaved: Math.max(0, before - after),
    shrunk: true,
  }
}
