// ============================================================
// services/predictiveSleep.ts — 预测性休眠 + 自唤醒机制
//
// 用户需求：
//   "sleep 是 agent 自带的，无需用户打开。预测性休眠——agent 说
//    '我在等虚拟机启动'时，自动建议 wait_for_command 而非继续轮询。
//    说白了就是 ai 自己唤醒，自带监测所有状态，不存在完全睡着。
//    底层触发到错误或不对的地方就自己醒来去发现问题去修。"
//
// 三大机制：
//   1. 流式检测：AI 输出里出现"等待意图"→ 注入提示引导用 wait 工具
//   2. 错误自唤醒：sleep 中检测到错误信号 → 立即唤醒 agent
//   3. 智能建议：根据上下文推荐最佳等待策略（命令/文件/定时）
// ============================================================
import { isAgentActive } from './agentActivity.js'

// ─── 等待意图模式（中英文）────────────────────────────────
const WAIT_PATTERNS: Array<{ pattern: RegExp; hint: string }> = [
  // 等命令/编译/构建完成
  { pattern: /等(?:待|候|).*(?:编译|构建|build|compile|启动|start|install|安装|部署|deploy)/i,
    hint: '检测到你在等待命令执行完成，建议调用 wait_for_command 而非继续轮询（省 token）' },
  // 等服务/虚拟机/容器启动
  { pattern: /等(?:待|候|).*(?:虚拟机|vm|容器|container|服务|service|server|数据库|database|redis|mysql)/i,
    hint: '检测到你在等服务启动，建议调用 wait_for_command 监控对应进程，启动完成自动唤醒' },
  // 等文件出现/变化
  { pattern: /等(?:待|候|).*(?:文件|file|日志|log|生成|output|产物)/i,
    hint: '检测到你在等文件出现/变化，建议调用 wait_for_file，文件就绪自动唤醒' },
  // 轮询/循环检测
  { pattern: /(?:轮询|循环|每隔|poll|loop|interval|sleep\s+\d|等待\s*\d+\s*秒)/i,
    hint: '检测到轮询意图，建议改用 wait_for_duration/wait_for_command，避免空转烧 token' },
  // 等待网络/响应
  { pattern: /等(?:待|候|).*(?:网络|network|响应|response|api|请求|request|超时|timeout)/i,
    hint: '检测到在等网络响应，建议 wait_for_command 监控对应端口或调用 wait_for_duration' },
  // 等 CI/CD
  { pattern: /等(?:待|候|).*(?:ci|cd|流水线|pipeline|github\s*actions|jenkins)/i,
    hint: '检测到在等 CI/CD，建议 wait_for_command 监控 gh run watch 或对应命令' },
]

// ─── 错误自唤醒模式 ───────────────────────────────────────
const ERROR_PATTERNS: RegExp[] = [
  /error:/i,
  /failed:/i,
  /exception/i,
  /traceback/i,
  /panic:/i,
  /fatal:/i,
  /segmentation fault/i,
  /command not found/i,
  /no such file/i,
  /permission denied/i,
  /connection refused/i,
  /timeout/i,
  /ECONNREFUSED/i,
  /ENOENT/i,
]

// ─── 流式检测：扫描 AI 输出文本 ────────────────────────────
// 返回是否检测到等待意图 + 建议提示
export function detectWaitIntent(text: string): { detected: boolean; hint: string } {
  if (!isAgentActive()) return { detected: false, hint: '' }

  for (const { pattern, hint } of WAIT_PATTERNS) {
    if (pattern.test(text)) {
      return { detected: true, hint }
    }
  }
  return { detected: false, hint: '' }
}

// ─── 错误检测：扫描输出是否含错误信号 ──────────────────────
export function detectError(text: string): boolean {
  return ERROR_PATTERNS.some(p => p.test(text))
}

// ─── 智能建议：根据上下文推荐最佳等待策略 ──────────────────
export interface SleepSuggestion {
  tool: 'wait_for_command' | 'wait_for_file' | 'wait_for_duration' | null
  reason: string
  params: Record<string, unknown>
}

export function suggestSleepStrategy(context: {
  lastCommand?: string
  mentionedFile?: string
  mentionedService?: string
  waitSeconds?: number
}): SleepSuggestion {
  // 有提及命令 → wait_for_command
  if (context.lastCommand) {
    return {
      tool: 'wait_for_command',
      reason: `检测到你在等待命令: ${context.lastCommand}`,
      params: { command: context.lastCommand, timeout: 300 },
    }
  }

  // 有提及文件 → wait_for_file
  if (context.mentionedFile) {
    return {
      tool: 'wait_for_file',
      reason: `检测到你在等文件: ${context.mentionedFile}`,
      params: { path: context.mentionedFile, timeout: 300 },
    }
  }

  // 有明确秒数 → wait_for_duration
  if (context.waitSeconds && context.waitSeconds > 0) {
    return {
      tool: 'wait_for_duration',
      reason: `等待 ${context.waitSeconds} 秒`,
      params: { seconds: context.waitSeconds },
    }
  }

  // 默认：不建议
  return { tool: null, reason: '', params: {} }
}

// ─── 从文本提取等待参数 ───────────────────────────────────
export function extractWaitContext(text: string): {
  lastCommand?: string
  mentionedFile?: string
  mentionedService?: string
  waitSeconds?: number
} {
  const ctx: { lastCommand?: string; mentionedFile?: string; mentionedService?: string; waitSeconds?: number } = {}

  // 提取命令（反引号包裹或 npm/yarn/docker/git 开头）
  const cmdMatch = text.match(/`([^`]*(?:npm|yarn|docker|git|node|python|cargo|make|build|test|run|start)[^`]*)`/)
  if (cmdMatch) ctx.lastCommand = cmdMatch[1]

  // 提取文件路径
  const fileMatch = text.match(/([\w./\\-]+\.(?:log|txt|json|out|err|tmp))/i)
  if (fileMatch) ctx.mentionedFile = fileMatch[1]

  // 提取服务名
  const svcMatch = text.match(/(?:虚拟机|vm|容器|container|服务|service|server|数据库|database|redis|mysql|postgres|mongo)/i)
  if (svcMatch) ctx.mentionedService = svcMatch[0]

  // 提取秒数
  const secMatch = text.match(/(\d+)\s*(?:秒|second|sec)/i)
  if (secMatch) ctx.waitSeconds = parseInt(secMatch[1], 10)

  return ctx
}

// ─── 构建 AI 可见的提示 ──────────────────────────────────
// 如果检测到等待意图，返回注入到下一轮的提示
export function buildSleepHint(streamText: string): string {
  const { detected, hint } = detectWaitIntent(streamText)
  if (!detected) return ''

  const ctx = extractWaitContext(streamText)
  const suggestion = suggestSleepStrategy(ctx)

  let result = `\n\n[系统提示] ${hint}`
  if (suggestion.tool) {
    result += `\n建议调用: ${suggestion.tool}(${JSON.stringify(suggestion.params)})`
    result += `\n原因: ${suggestion.reason}`
    result += `\n这样做可以避免空转烧 token，事件触发后自动唤醒你继续。`
  }
  return result
}

// ─── 错误自唤醒：检测工具输出里的错误 ─────────────────────
// 当 sleep 中的监控/命令输出含错误 → 立即唤醒 agent 处理
export function checkErrorAndWake(output: string): boolean {
  if (!isAgentActive()) return false
  return detectError(output)
}
