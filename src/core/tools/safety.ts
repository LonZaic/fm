// ============================================================
// 安全沙箱 — 危险命令扫描、文件备份、只读模式
// ============================================================

import { existsSync } from 'fs'
import { readFile, copyFile, mkdir } from 'fs/promises'
import { join, dirname, basename, resolve } from 'path'

/** 项目根目录（所有文件操作必须在此目录内） */
const PROJECT_ROOT = resolve(process.cwd())

/** 是否开启只读模式（禁止写入、禁止执行命令） */
export function isReadonlyMode(): boolean {
  return process.env.FORGEMETEOR_READONLY === '1' || process.env.FORGEMETEOR_READONLY === 'true'
}

/** 命令风险等级 */
export type RiskLevel = 'safe' | 'warn' | 'dangerous'

export interface SafetyCheck {
  level: RiskLevel
  reason?: string
}

const DANGEROUS_PATTERNS = [
  // 删除根目录或通配
  { pattern: /\brm\s+-rf\s+\/\s*$/i, reason: '删除根目录' },
  { pattern: /\brm\s+.*?\s+\/\s*$/i, reason: '删除根目录' },
  { pattern: /\brm\s+-rf\s+\/\*+/i, reason: '递归删除根目录内容' },
  { pattern: /\brm\s+-rf\s+~\/\.?\*/i, reason: '删除用户主目录内容' },
  { pattern: /\brmdir\s+\/s\s+\/q\s+/i, reason: 'Windows 强制删除目录' },
  { pattern: /\bdel\s+\/f\s+\/s\s+\/q\s+/i, reason: 'Windows 强制删除文件' },
  // 写块设备 / 格式化
  { pattern: /\bdd\s+.*\bof=\/dev\//i, reason: '直接写入块设备' },
  { pattern: /\bmkfs\./i, reason: '格式化文件系统' },
  { pattern: /\bformat\s+[a-z]:/i, reason: '格式化磁盘' },
  // fork bomb
  { pattern: /:\s*\(\s*\)\s*\{\s*:\s*\|:\s*&\s*\}\s*;\s*:/i, reason: 'fork bomb' },
  // 系统关机 / 重启
  { pattern: /\b(shutdown|reboot|poweroff|halt)\s+/i, reason: '系统关机/重启命令' },
  // git 强制推送
  { pattern: /\bgit\s+push\s+.*--force\b/i, reason: 'git 强制推送' },
  { pattern: /\bgit\s+push\s+.*-f\b/i, reason: 'git 强制推送' },
  // 修改系统配置
  { pattern: /\bchmod\s+-R\s+777\s+\//i, reason: '递归修改根目录权限' },
  { pattern: /\bchown\s+-R\s+.*\s+\//i, reason: '递归修改根目录所有者' },
]

const WARN_PATTERNS = [
  { pattern: /\brm\s+-rf\s+/i, reason: '递归强制删除' },
  { pattern: /\brm\s+-f\s+\//i, reason: '强制删除系统路径' },
  { pattern: /\bdel\s+\/f\s+\/q\s+/i, reason: 'Windows 强制删除' },
  { pattern: /\bgit\s+reset\s+--hard\b/i, reason: 'git 强制重置' },
  { pattern: /\bgit\s+clean\s+-fd/i, reason: 'git 强制清理未跟踪文件' },
]

/**
 * 扫描命令风险等级
 *
 * @param command 要执行的 shell 命令
 * @returns SafetyCheck
 */
export function scanCommandRisk(command: string): SafetyCheck {
  for (const d of DANGEROUS_PATTERNS) {
    if (d.pattern.test(command)) return { level: 'dangerous', reason: d.reason }
  }
  for (const w of WARN_PATTERNS) {
    if (w.pattern.test(command)) return { level: 'warn', reason: w.reason }
  }
  return { level: 'safe' }
}

// ════════════════════════════════════════════════
// 路径遍历防护
// ════════════════════════════════════════════════

/**
 * 检查文件路径是否安全
 *
 * 只拦截真正的路径遍历攻击（如 ../../../etc/passwd），
 * 不拦截其他驱动器的合法绝对路径（如 D:\learning-platform\main.py）。
 *
 * @param targetPath 要检查的文件路径
 * @returns 安全则返回 { safe: true, resolved: string }，危险则返回 { safe: false, reason: string }
 */
export function checkPathTraversal(targetPath: string): {
  safe: boolean
  resolved: string
  reason?: string
} {
  // 解析为绝对路径
  const resolved = resolve(targetPath)

  // 只拦截真正危险的路径:
  // 1. 包含 ../ 或 ..\ 的路径（试图逃逸到上级目录）
  const normalizedPath = targetPath.replace(/\\/g, '/')
  const normalizedRoot = PROJECT_ROOT.toLowerCase().replace(/\\/g, '/')
  const normalizedTarget = resolved.toLowerCase().replace(/\\/g, '/')

  if (normalizedPath.includes('..')) {
    // 有 .. 时检查是否还能落在项目目录内
    if (!normalizedTarget.startsWith(normalizedRoot)) {
      return {
        safe: false,
        resolved,
        reason: `路径遍历攻击: "${targetPath}" 试图访问项目目录外的路径。`,
      }
    }
  }

  // 2. 禁止写入系统关键目录
  const SYSTEM_DIRS = ['/windows/', '/windows\\', '/system32/', '/etc/', '/bin/', '/usr/', '/boot/']
  for (const sysDir of SYSTEM_DIRS) {
    if (normalizedTarget.startsWith(sysDir) || normalizedTarget.includes(sysDir)) {
      return {
        safe: false,
        resolved,
        reason: `禁止写入系统目录: "${targetPath}"。`,
      }
    }
  }

  // 3. 禁止写入 .git 目录
  if (normalizedTarget.includes('/.git/') || normalizedTarget.endsWith('/.git')) {
    return {
      safe: false,
      resolved,
      reason: `禁止写入 .git 目录: "${targetPath}"。Git 操作请用 bash git 命令。`,
    }
  }

  return { safe: true, resolved }
}

/**
 * 检查路径是否在项目目录内（用于读操作 — 只警告不拒绝）
 */
export function isPathInProject(targetPath: string): boolean {
  const resolved = resolve(targetPath)
  const normalizedRoot = PROJECT_ROOT.toLowerCase().replace(/\\/g, '/')
  const normalizedTarget = resolved.toLowerCase().replace(/\\/g, '/')
  return normalizedTarget.startsWith(normalizedRoot)
}

// ════════════════════════════════════════════════
// 命令注入防护
// ════════════════════════════════════════════════

/**
 * 检测命令中是否包含命令注入模式
 *
 * 危险的注入模式:
 *   $(...) — 命令替换
 *   `...` — 反引号命令替换
 *   ${...} — 变量展开中执行命令
 *   ; — 命令分隔符（在允许列表外）
 *   && / || — 逻辑链（可能导致意外命令执行）
 *
 * @param command 要检查的 shell 命令
 * @returns 如果包含注入模式，返回 { safe: false, reason }
 */
export function checkCommandInjection(command: string): {
  safe: boolean
  reason?: string
} {
  // 1. 命令替换 $(...)
  if (/\$\(/.test(command)) {
    return {
      safe: false,
      reason: '命令包含 $(...) 命令替换，可能是注入攻击。如需计算请用 mcp_calculator。',
    }
  }

  // 2. 反引号命令替换
  if (/`[^`]+`/.test(command)) {
    return {
      safe: false,
      reason: '命令包含反引号命令替换，可能是注入攻击。',
    }
  }

  // 3. 变量展开中嵌套命令 ${...}
  if (/\$\{[^}]*(?:\$\(|`)[^}]*\}/.test(command)) {
    return {
      safe: false,
      reason: '命令包含嵌套命令替换，可能是注入攻击。',
    }
  }

  // 4. 管道到 shell (curl ... | sh, curl ... | bash)
  if (/\|\s*(sh|bash|zsh|dash|ksh)(\s|$)/i.test(command)) {
    return {
      safe: false,
      reason: '禁止管道到 shell 解释器 (curl|sh 模式)，这是常见的安全漏洞。',
    }
  }

  // 5. 输入/输出重定向到敏感路径
  if (/>\s*\/etc\//.test(command) || />>\s*\/etc\//.test(command)) {
    return {
      safe: false,
      reason: '禁止重定向到系统配置目录 /etc/。',
    }
  }

  return { safe: true }
}

const BACKUP_DIR = join(process.cwd(), '.forgemeteor', 'backups')

/**
 * 写文件前备份原文件
 *
 * @param filePath 目标文件路径
 * @returns 是否成功备份（原文件不存在也算成功）
 */
export async function backupFile(filePath: string): Promise<boolean> {
  if (!existsSync(filePath)) return true
  try {
    const dir = join(BACKUP_DIR, dirname(filePath).replace(/[:\\/]+/g, '_'))
    if (!existsSync(dir)) await mkdir(dir, { recursive: true })
    const backupPath = join(dir, `${basename(filePath)}.${Date.now()}.bak`)
    await copyFile(filePath, backupPath)
    return true
  } catch {
    return false
  }
}

/**
 * 读取备份列表（调试用）
 */
export async function listBackups(): Promise<string[]> {
  try {
    const { readdir } = await import('fs/promises')
    const files: string[] = []
    async function scan(dir: string) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name)
        if (entry.isDirectory()) await scan(p)
        else if (entry.name.endsWith('.bak')) files.push(p)
      }
    }
    if (existsSync(BACKUP_DIR)) await scan(BACKUP_DIR)
    return files
  } catch {
    return []
  }
}

/**
 * BackupManager — 备份文件管理
 *
 * 提供:
 *   - list(): 列出所有备份，包含文件名、原始路径、大小、时间
 *   - cleanup(days): 删除超过 N 天的旧备份
 */
export const BackupManager = {
  /** 列出所有备份的详细信息 */
  async list(): Promise<Array<{ name: string; path: string; size: number; time: number }>> {
    try {
      const { readdir, stat } = await import('fs/promises')
      const results: Array<{ name: string; path: string; size: number; time: number }> = []

      async function scan(dir: string) {
        if (!existsSync(dir)) return
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const p = join(dir, entry.name)
          if (entry.isDirectory()) {
            await scan(p)
          } else if (entry.name.endsWith('.bak')) {
            const s = await stat(p)
            results.push({
              name: entry.name,
              path: p,
              size: s.size,
              time: s.mtimeMs,
            })
          }
        }
      }

      await scan(BACKUP_DIR)
      return results.sort((a, b) => b.time - a.time)
    } catch {
      return []
    }
  },

  /** 清理超过 `maxAgeDays` 天的旧备份，返回删除数量 */
  async cleanup(maxAgeDays: number = 7): Promise<number> {
    try {
      const { unlink } = await import('fs/promises')
      const all = await this.list()
      const cutoff = Date.now() - maxAgeDays * 86400_000
      let deleted = 0

      for (const b of all) {
        if (b.time < cutoff) {
          try {
            await unlink(b.path)
            deleted++
          } catch {
            // 单个文件删除失败不影响其他
          }
        }
      }

      return deleted
    } catch {
      return 0
    }
  },

  /** 获取备份总数和总大小 */
  async stats(): Promise<{ count: number; totalSize: number }> {
    const all = await this.list()
    return {
      count: all.length,
      totalSize: all.reduce((s, b) => s + b.size, 0),
    }
  },
}
