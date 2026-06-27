// ============================================================
// Agent 追踪器 — 全链路可观测性
//
// 追踪每一轮 LLM 调用、工具执行、Agent 生成
// 支持 JSON 导出和时间线可视化
// ============================================================
import type { TraceStep, TraceSpan } from '../types.js'

/** 当前活跃的 span */
let currentSpan: TraceSpan | null = null

/** 历史 spans */
const spanHistory: TraceSpan[] = []

/** 开始一个新的追踪 span */
export function startSpan(name: string, metadata: Record<string, unknown> = {}): TraceSpan {
  const span: TraceSpan = {
    id: `span-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    steps: [],
    startedAt: Date.now(),
    totalTokens: 0,
    metadata,
  }
  currentSpan = span
  return span
}

/** 结束当前 span */
export function endSpan(metadata?: Record<string, unknown>): TraceSpan | null {
  if (!currentSpan) return null
  currentSpan.endedAt = Date.now()
  if (metadata) Object.assign(currentSpan.metadata, metadata)
  spanHistory.push(currentSpan)
  const span = { ...currentSpan }
  currentSpan = null
  return span
}

/** 添加一个追踪步骤 */
export function addStep(
  type: TraceStep['type'],
  data: Record<string, unknown>,
  tokenCount?: number,
): TraceStep {
  const step: TraceStep = {
    id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    timestamp: Date.now(),
    durationMs: 0,
    data,
    tokenCount,
  }

  if (currentSpan) {
    currentSpan.steps.push(step)
    if (tokenCount) currentSpan.totalTokens += tokenCount
  }

  return step
}

/** 追踪 LLM 调用 */
export async function traceLLMCall(
  fn: () => Promise<{ text: string; reasoning?: string; tokenCount?: number }>,
  metadata: Record<string, unknown> = {},
): Promise<{ text: string; reasoning?: string }> {
  const startTime = Date.now()
  const stepId = `step-${startTime}-llm`

  try {
    const result = await fn()
    const step: TraceStep = {
      id: stepId,
      type: 'llm_call',
      timestamp: startTime,
      durationMs: Date.now() - startTime,
      data: {
        ...metadata,
        textPreview: result.text.slice(0, 200),
        hasReasoning: !!result.reasoning,
      },
      tokenCount: result.tokenCount || roughEstimate(result.text),
    }

    if (currentSpan) {
      currentSpan.steps.push(step)
      currentSpan.totalTokens += step.tokenCount || 0
    }

    return result
  } catch (e: any) {
    const step: TraceStep = {
      id: stepId,
      type: 'llm_call',
      timestamp: startTime,
      durationMs: Date.now() - startTime,
      data: { ...metadata, error: e.message },
    }
    if (currentSpan) currentSpan.steps.push(step)
    throw e
  }
}

/** 追踪工具调用 */
export async function traceToolCall(
  toolName: string,
  toolArgs: Record<string, unknown>,
  fn: () => Promise<string>,
): Promise<{ output: string; isError: boolean }> {
  const startTime = Date.now()
  const stepId = `step-${startTime}-tool`

  try {
    const output = await fn()
    const step: TraceStep = {
      id: stepId,
      type: 'tool_call',
      timestamp: startTime,
      durationMs: Date.now() - startTime,
      data: {
        toolName,
        args: JSON.stringify(toolArgs).slice(0, 300),
        success: true,
        outputPreview: output.slice(0, 200),
      },
    }

    if (currentSpan) currentSpan.steps.push(step)
    return { output, isError: false }
  } catch (e: any) {
    const step: TraceStep = {
      id: stepId,
      type: 'tool_call',
      timestamp: startTime,
      durationMs: Date.now() - startTime,
      data: {
        toolName,
        args: JSON.stringify(toolArgs).slice(0, 200),
        success: false,
        error: e.message,
      },
    }

    if (currentSpan) {
      currentSpan.steps.push(step)
      currentSpan.totalTokens += step.tokenCount || 0
    }
    return { output: e.message, isError: true }
  }
}

/** 获取所有历史 span（只读视图，给 /trace 命令可视化用） */
export function getSpanHistory(): TraceSpan[] {
  return spanHistory
}

/** 获取最近一个已结束的 span（给 /trace 默认展示用） */
export function getLastSpan(): TraceSpan | null {
  return spanHistory.length > 0 ? spanHistory[spanHistory.length - 1]! : null
}

/** 获取 trace 摘要 */
export function getTraceSummary(): {
  totalSpans: number
  totalSteps: number
  totalTokens: number
  totalDurationMs: number
  toolCalls: number
  llmCalls: number
  errors: number
} {
  let totalSteps = 0, totalTokens = 0, totalDurationMs = 0, toolCalls = 0, llmCalls = 0, errors = 0

  for (const span of spanHistory) {
    totalSteps += span.steps.length
    totalTokens += span.totalTokens
    if (span.endedAt) totalDurationMs += span.endedAt - span.startedAt
    for (const step of span.steps) {
      if (step.type === 'tool_call' || step.type === 'tool_result') toolCalls++
      if (step.type === 'llm_call') llmCalls++
      if (step.data.error) errors++
    }
  }

  return {
    totalSpans: spanHistory.length,
    totalSteps,
    totalTokens,
    totalDurationMs,
    toolCalls,
    llmCalls,
    errors,
  }
}

/** 导出完整 trace 为 JSON */
export function exportTrace(): { spans: TraceSpan[]; summary: ReturnType<typeof getTraceSummary> } {
  return {
    spans: spanHistory,
    summary: getTraceSummary(),
  }
}

/** 获取当前 span (用于流式回调中追加数据) */
export function getCurrentSpan(): TraceSpan | null {
  return currentSpan
}

/** 清空历史 */
export function clearTraces(): void {
  spanHistory.length = 0
  currentSpan = null
}

/** 粗略 token 估算 */
function roughEstimate(text: string): number {
  return Math.round(text.length / 3)
}
