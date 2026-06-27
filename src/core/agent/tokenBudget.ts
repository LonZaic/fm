// ============================================================
// Token 预算追踪器 — CC-style Budget Management
// ============================================================
// DeepSeek V4 上下文窗口是 1,000,000 tokens。
// 但真正能有效利用的没有那么多——上下文越长，AI 越"健忘"。
//
// 所以设置了一个 800,000 的"软上限":
//   - 75% (60万): 提醒 AI "专注核心任务，别探索了"
//   - 90% (72万): 强制停止工具调用，要求 AI 给出最终总结
//
// 还有一个收益递减检测:
//   如果最近3轮每轮输出 < 500 tokens → 说明 AI 在"水"
//   → 提醒它早点结束
// ============================================================
import { CONTEXT_CONFIG } from '../config.js'

// ─── 类型 ──────────────────────────────────────────────────

export interface BudgetStatus {
  used: number           // 已消耗 token 数
  inputTokens: number    // 输入 token 数
  outputTokens: number   // 输出 token 数
  remaining: number      // 剩余 token 数
  pct: number            // 消耗百分比 (0-1)
  shouldNudge: boolean   // 是否应该提醒（75%-90%）
  shouldForceStop: boolean  // 是否应该强制停止（>90%）
  diminishing: boolean   // 是否收益递减（最近产出很少）
  totalBudget: number    // 总预算
  toolSpending: Record<string, number>  // 每个工具类型的实际花费
  toolLimits: Record<string, number>    // 每个工具类型的预算上限
}

/** API 返回的用量信息 */
export interface ApiUsage {
  inputTokens: number
  outputTokens: number
  totalTokens?: number
}

export interface BudgetTracker {
  recordInput(tokens: number): void
  recordOutput(tokens: number, round: number): void
  recordApiUsage(usage: ApiUsage): void        // 用 API 返回值精确记录
  recordToolCost(toolName: string): void       // 按工具类型记录预算消耗
  getStatus(): BudgetStatus
  getNudgeMessage(): string | null             // 获取提醒/警告消息
  isToolOverBudget(toolName: string): boolean  // 检查单个工具是否超预算
  getToolBudgetWarnings(): string[]            // 获取所有超预算工具警告
  reset(): void
}

// ─── Token 估算 ────────────────────────────────────────────

/**
 * 估算消息数组的 token 数
 *
 * 中英文混合时大约 2.5 字符 = 1 token。
 * 这是粗估，因为 tokenizer 的切分规则很复杂。
 * API 返回的 usage 才是精确值。
 */
export function estimateTokens(messages: { role: string; content: string }[]): number {
  if (!messages || !messages.length) return 0
  let totalChars = 0
  for (const m of messages) {
    if (typeof m.content === 'string') totalChars += m.content.length
  }
  return Math.ceil(totalChars / 2.5)  // 向上取整
}

/** 估算单段文本的 token 数 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 2.5)
}

// ─── BudgetTracker 工厂 ────────────────────────────────────

export function createBudgetTracker(totalBudget?: number): BudgetTracker {
  const budget = totalBudget || CONTEXT_CONFIG.totalBudget || 800_000
  let inputTokens = 0
  let outputTokens = 0

  // 每轮的输出记录 → 用于收益递减检测
  const roundOutputs: { round: number; tokens: number }[] = []
  const DIMINISHING_WINDOW = 3       // 看最近3轮
  const DIMINISHING_THRESHOLD = 500  // 每轮输出低于500 token → "水"

  // 工具类型预算权重: 读文件/搜索便宜，写文件/执行命令/子Agent较贵
  const TOOL_COST_WEIGHTS: Record<string, number> = {
    read_file: 0.5,
    glob: 0.3,
    search: 0.4,
    file_write: 1.5,
    bash: 1.2,
    spawn_agent: 1.5,
    web_search: 1.0,
    web: 0.8,
    mcp_calculator: 0.2,
    mcp_datetime: 0.2,
    mcp_json_format: 0.2,
    mcp_base64: 0.2,
  }
  const DEFAULT_TOOL_COST = 0.8

  // 每种工具类型的预算上限（占总预算的百分比）
  const TOOL_BUDGET_CAPS: Record<string, number> = {
    spawn_agent: 0.30,   // 子Agent最多占30%预算
    bash: 0.25,          // 命令行最多占25%预算
    file_write: 0.20,    // 写文件最多占20%预算
    web_search: 0.10,    // 网络搜索最多占10%预算
    web: 0.10,           // 网络请求最多占10%预算
  }
  const DEFAULT_TOOL_CAP = 0.40  // 未指定工具默认上限40%

  // 每工具实际花费追踪
  const toolSpending: Record<string, number> = {}

  // ── 记录输入/输出 ──────────────────────────────────
  function recordInput(tokens: number) {
    inputTokens += Math.max(0, Math.round(tokens))
  }

  function recordOutput(tokens: number, round: number) {
    const t = Math.max(0, Math.round(tokens))
    outputTokens += t
    roundOutputs.push({ round, tokens: t })
    // 只保留最近10轮的记录
    if (roundOutputs.length > 10) roundOutputs.shift()
  }

  /** 用 API 返回的精确值覆盖估算值 */
  function recordApiUsage(usage: ApiUsage) {
    inputTokens = Math.max(inputTokens, Math.round(usage.inputTokens))
    outputTokens = Math.max(outputTokens, Math.round(usage.outputTokens))
  }

  /** 按工具类型记录预算消耗（读文件便宜，写文件/子Agent较贵） */
  function recordToolCost(toolName: string) {
    const weight = TOOL_COST_WEIGHTS[toolName] ?? DEFAULT_TOOL_COST
    const cost = Math.round(500 * weight)
    inputTokens += cost
    toolSpending[toolName] = (toolSpending[toolName] || 0) + cost
  }

  /** 检查指定工具是否超过其预算上限 */
  function isToolOverBudget(toolName: string): boolean {
    const spent = toolSpending[toolName] || 0
    const cap = TOOL_BUDGET_CAPS[toolName] ?? DEFAULT_TOOL_CAP
    const limit = Math.round(budget * cap)
    return spent > limit && limit > 0
  }

  /** 获取所有超预算工具的警告 */
  function getToolBudgetWarnings(): string[] {
    const warnings: string[] = []
    for (const [tool, spent] of Object.entries(toolSpending)) {
      const cap = TOOL_BUDGET_CAPS[tool] ?? DEFAULT_TOOL_CAP
      const limit = Math.round(budget * cap)
      if (spent > limit && limit > 0) {
        const pct = Math.round((spent / budget) * 100)
        warnings.push(`${tool}: 已消耗 ${pct}% 预算 (上限 ${Math.round(cap * 100)}%)`)
      }
    }
    return warnings
  }

  // ── 获取当前状态 ──────────────────────────────────
  function getStatus(): BudgetStatus {
    const totalUsed = inputTokens + outputTokens
    const remaining = Math.max(0, budget - totalUsed)
    const pct = budget > 0 ? totalUsed / budget : 0

    // 判断提醒/强制停止
    const shouldNudge = pct >= CONTEXT_CONFIG.budgetNudgeThreshold    // >= 75%
                     && pct < CONTEXT_CONFIG.budgetForceThreshold    // < 90%
    const shouldForceStop = pct >= CONTEXT_CONFIG.budgetForceThreshold // >= 90%

    // 收益递减检测: 最近3轮每轮输出都很少
    let diminishing = false
    if (roundOutputs.length >= DIMINISHING_WINDOW) {
      const recent = roundOutputs.slice(-DIMINISHING_WINDOW)
      const allSmall = recent.every(r => r.tokens < DIMINISHING_THRESHOLD)
      diminishing = allSmall && pct > 0.5  // 预算已过一半才算
    }

    // 构建每工具预算上限
    const toolLimits: Record<string, number> = {}
    for (const [tool, cap] of Object.entries(TOOL_BUDGET_CAPS)) {
      toolLimits[tool] = Math.round(budget * cap)
    }

    return {
      used: totalUsed,
      inputTokens,
      outputTokens,
      remaining,
      pct: Math.round(pct * 100) / 100,  // 保留两位小数
      shouldNudge,
      shouldForceStop,
      diminishing,
      totalBudget: budget,
      toolSpending: { ...toolSpending },
      toolLimits,
    }
  }

  // ── 获取提醒消息 ──────────────────────────────────
  // 消息分3级:
  //   强制停止: 最严重的警告
  //   提醒+递减: 产出太少
  //   提醒: 一般提醒
  function getNudgeMessage(): string | null {
    const status = getStatus()

    if (status.shouldForceStop) {
      return `[系统] 🛑 Token 预算耗尽 (${Math.round(status.pct * 100)}%, 剩余 ${Math.round(status.remaining / 1000)}K)。

立刻停止一切工具调用。你现在只能输出文本。
1. 总结已完成的工作（列出改动的文件）
2. 标注未完成的部分
3. 给出下一步建议
不要调用任何工具 — 直接用文字回复。`
    }
    if (status.shouldNudge && status.diminishing) {
      return `[系统] ⚠️ Token 预算 ${Math.round(status.pct * 100)}%，产出递减。

最近几轮工具调用没有实质进展。建议：
1. 放弃当前低效方向
2. 给出已完成的总结
3. 让用户决定是否继续深挖`
    }
    if (status.shouldNudge) {
      return `[系统] ⚡ Token 预算 ${Math.round(status.pct * 100)}% (剩余 ${Math.round(status.remaining / 1000)}K)。

优先完成核心任务。暂停不必要的探索和验证。聚焦：用户最关心的那 1-2 件事。`
    }
    return null
  }

  function reset() {
    inputTokens = 0
    outputTokens = 0
    roundOutputs.length = 0
    for (const key of Object.keys(toolSpending)) delete toolSpending[key]
  }

  return { recordInput, recordOutput, recordApiUsage, recordToolCost, getStatus, getNudgeMessage, isToolOverBudget, getToolBudgetWarnings, reset }
}
