// ════════════════════════════════════════════════════════════
// services/copilot.ts — 副驾主动提醒模式
// ════════════════════════════════════════════════════════════
// 核心思想：AI 不等你问，在空闲空隙里后台跑轻量检查，主动发现问题提醒。
//   - 检测测试失败（最近改过的文件 → 跑对应测试）
//   - 检测依赖漏洞（package.json 依赖版本对比已知漏洞库）
//   - 检测缺少测试的文件（最近改动文件 + 是否有同名 .test.ts）
//   - 检测 TODO/FIXME 累积
//
// 设计原则：
//   - 非阻塞：所有检查 ≤ 3 秒，超时即放弃
//   - 不打扰：每次只推一条最高优先级的提醒，不打断主对话
//   - 可关闭：copilot.enable = false 完全停用
//   - 去重：同种提醒 30 分钟内只触发一次
// ════════════════════════════════════════════════════════════
import { existsSync, readFileSync } from 'fs'
import { execSync } from 'node:child_process'
import { join } from 'path'

export interface CopilotConfig {
  enable: boolean
  /** 两次提醒最短间隔（毫秒），避免刷屏 */
  minIntervalMs: number
  /** 单次检查超时（毫秒） */
  checkTimeoutMs: number
}

export const DEFAULT_COPILOT_CONFIG: CopilotConfig = {
  enable: true,
  minIntervalMs: 30 * 60 * 1000, // 30 分钟
  checkTimeoutMs: 3000,
}

export interface CopilotFinding {
  severity: 'info' | 'warn' | 'error'
  category: 'test' | 'dependency' | 'coverage' | 'todo' | 'lint'
  title: string
  detail: string
  suggestion: string
  /** 文件路径或命令，用户可点击/复制 */
  ref?: string
}

// ─── 去重状态 ─────────────────────────────────────────

const recentFindings = new Map<string, number>() // category → 上次触发时间

function shouldEmit(category: CopilotFinding['category'], minIntervalMs: number): boolean {
  const now = Date.now()
  const last = recentFindings.get(category) || 0
  if (now - last < minIntervalMs) return false
  recentFindings.set(category, now)
  return true
}

// ─── 检查器 ────────────────────────────────────────────

/** 检测最近改过的文件是否缺测试 */
function checkMissingTests(cwd: string): CopilotFinding | null {
  try {
    const out = execSync('git diff --name-only HEAD~5 2>$null', {
      cwd, encoding: 'utf-8', timeout: 1500,
    }).trim()
    if (!out) return null
    const files = out.split('\n').filter(f => /\.(ts|tsx|js|jsx)$/.test(f) && !f.includes('.test.') && !f.includes('.spec.'))
    const missing: string[] = []
    for (const f of files.slice(0, 8)) {
      const testFile = f.replace(/(\.[^.]+)$/, '.test$1')
      if (!existsSync(join(cwd, testFile))) missing.push(f)
    }
    if (missing.length === 0) return null
    return {
      severity: 'info',
      category: 'coverage',
      title: `${missing.length} 个最近改动的文件缺测试`,
      detail: missing.slice(0, 3).join('\n') + (missing.length > 3 ? `\n...还有 ${missing.length - 3} 个` : ''),
      suggestion: '可以为这些文件补单测，避免回归。/map hub 看哪些是核心文件优先补',
      ref: missing[0],
    }
  } catch {
    return null
  }
}

/** 检测项目里的 TODO/FIXME 累积 */
function checkTodoBacklog(cwd: string): CopilotFinding | null {
  try {
    // 只扫 src/，避免 node_modules
    const out = execSync('git grep -c "TODO\\|FIXME" 2>$null', {
      cwd, encoding: 'utf-8', timeout: 2000,
    }).trim()
    if (!out) return null
    const lines = out.split('\n')
    let total = 0
    const hot: string[] = []
    for (const line of lines) {
      const m = line.match(/^(.+?):(\d+)$/)
      if (!m) continue
      const count = parseInt(m[2]!, 10)
      total += count
      if (count >= 3) hot.push(`${m[1]} (${count})`)
    }
    if (total < 5) return null // 不值得提
    return {
      severity: 'info',
      category: 'todo',
      title: `代码里累积了 ${total} 处 TODO/FIXME`,
      detail: hot.slice(0, 5).join('\n'),
      suggestion: '考虑抽空清理，否则会变成技术债。/map callers 看影响面',
    }
  } catch {
    return null
  }
}

/** 检测 package.json 依赖是否有已知漏洞（npm audit 简版）*/
function checkDependencyVuln(cwd: string): CopilotFinding | null {
  if (!existsSync(join(cwd, 'package.json'))) return null
  try {
    const out = execSync('npm audit --json 2>$null', {
      cwd, encoding: 'utf-8', timeout: 3000,
    }).trim()
    const audit = JSON.parse(out)
    const summary = audit?.metadata?.vulnerabilities
    if (!summary) return null
    const total = (summary.high || 0) + (summary.critical || 0)
    if (total === 0) return null
    return {
      severity: total > 0 ? 'error' : 'warn',
      category: 'dependency',
      title: `检测到 ${total} 个高危依赖漏洞`,
      detail: `high: ${summary.high || 0} · critical: ${summary.critical || 0}`,
      suggestion: '运行 npm audit 查看详情，优先升级 critical 的依赖',
      ref: 'npm audit',
    }
  } catch {
    return null
  }
}

/** 检测最近一次测试是否失败（读最近修改时间最近的 test 文件 mtime，跑测试）*/
function checkRecentTestFailure(cwd: string): CopilotFinding | null {
  // 简化版：检测是否有 .last-test-failed 标记文件（由 testRunner 写入）
  const marker = join(cwd, '.forgemeteor', '.last-test-failed')
  if (!existsSync(marker)) return null
  try {
    const content = readFileSync(marker, 'utf-8').trim()
    if (!content) return null
    return {
      severity: 'warn',
      category: 'test',
      title: '检测到上一次测试失败了',
      detail: content.slice(0, 200),
      suggestion: '要不要我用 AI 帮你修？回复 "修测试" 即可',
      ref: content.split('\n')[0],
    }
  } catch {
    return null
  }
}

// ─── 主入口 ─────────────────────────────────────────

export interface CopilotContext {
  cwd: string
  config: CopilotConfig
}

/**
 * 运行所有副驾检查，返回最高优先级的一条提醒（或 null）
 *
 * 设计：每次只返回一条，避免刷屏。优先级 error > warn > info。
 * 同类提醒在 minIntervalMs 内不会重复触发。
 */
export function runCopilotCheck(ctx: CopilotContext): CopilotFinding | null {
  if (!ctx.config.enable) return null

  const findings: CopilotFinding[] = []
  const checks = [
    checkRecentTestFailure,
    checkDependencyVuln,
    checkMissingTests,
    checkTodoBacklog,
  ]

  for (const check of checks) {
    try {
      const f = check(ctx.cwd)
      if (f && shouldEmit(f.category, ctx.config.minIntervalMs)) {
        findings.push(f)
      }
    } catch {
      // 单个检查失败不影响其他
    }
  }

  if (findings.length === 0) return null

  // 按严重度排序：error > warn > info
  const severityOrder = { error: 0, warn: 1, info: 2 }
  findings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity])
  return findings[0]!
}

/** 把 finding 渲染成适合 onStream 推送的文本 */
export function formatFindingAsStream(f: CopilotFinding): string {
  const icon = { error: '🚨', warn: '⚠️', info: '💡' }[f.severity]
  const tag = { test: '测试', dependency: '依赖', coverage: '覆盖率', todo: 'TODO', lint: 'Lint' }[f.category]
  return `\n\n${icon} [副驾·${tag}] ${f.title}\n${f.detail}\n建议: ${f.suggestion}\n`
}

/** 标记测试失败（供 testRunner 调用，触发副驾提醒） */
export function markTestFailure(detail: string, cwd: string): void {
  try {
    const marker = join(cwd, '.forgemeteor', '.last-test-failed')
    const { writeFileSync, mkdirSync } = require('fs')
    mkdirSync(join(cwd, '.forgemeteor'), { recursive: true })
    writeFileSync(marker, detail, 'utf-8')
    // 同时清除去重，让下次副驾检查立刻看到
    recentFindings.delete('test')
  } catch {
    // 静默失败
  }
}

/** 清除测试失败标记（测试通过后调用） */
export function clearTestFailure(cwd: string): void {
  const marker = join(cwd, '.forgemeteor', '.last-test-failed')
  try {
    if (existsSync(marker)) {
      const { unlinkSync } = require('fs')
      unlinkSync(marker)
    }
  } catch {
    // 静默
  }
}
