// ════════════════════════════════════════════════════════════
// project-paths.ts — 项目级记忆文件路径管理
// ════════════════════════════════════════════════════════════
// 记忆隔离策略（用户明确要求）：
//   - 涉及项目 → 按项目路径 hash 分目录，持久化到磁盘
//   - 没涉及项目 → 不持久化，只在当前对话/接力链里共享
//   - 新对话默认空记忆，除非检测到用户消息涉及项目
//
// 项目路径检测优先级：
//   1. 用户消息中明确提到的绝对路径（D:\xxx 或 /xxx）
//   2. cwd 如果是项目目录（有 .git/package.json/pyproject.toml 等）
//   3. 否则 = null（对话级记忆，不持久化）
// ════════════════════════════════════════════════════════════
import { homedir } from 'os'
import { join, basename, resolve, sep } from 'path'
import { existsSync, statSync } from 'fs'

export const GLOBAL_DIR = join(homedir(), '.forgemeteor')
const PROJECTS_DIR = join(GLOBAL_DIR, 'projects')

/**
 * 从用户消息中提取项目路径
 * 匹配 Windows 绝对路径（D:\xxx）和 Unix 绝对路径（/xxx）
 * 返回规范化后的绝对路径，或 null
 */
export function detectProjectPath(userMessage: string): string | null {
  if (!userMessage) return null

  // Windows: 盘符开头  D:\xxx  D:/xxx  D:\xxx\yyy
  // Unix: /xxx/yyy
  // 排除 http:// 和 file://
  const winPattern = /(?:^|[^\w:/])([A-Za-z]:[\\/][\w\-\.\\/\u4e00-\u9fa5 ]+?)(?=[\s,。、）)】\]]|$)/g
  const unixPattern = /(?:^|[^\w:/])(\/[\w\-\.\/\u4e00-\u9fa5 ]+?)(?=[\s,。、）)】\]]|$)/g

  const candidates: string[] = []
  let m: RegExpExecArray | null

  while ((m = winPattern.exec(userMessage)) !== null) {
    const p = m[1].replace(/[\\/]/g, sep).trim()
    if (looksLikeProject(p)) candidates.push(resolve(p))
  }
  while ((m = unixPattern.exec(userMessage)) !== null) {
    const p = m[1].trim()
    if (looksLikeProject(p)) candidates.push(resolve(p))
  }

  if (candidates.length > 0) return candidates[0]!

  // 没提到路径 → 看 cwd 是不是项目
  if (looksLikeProject(process.cwd())) return resolve(process.cwd())

  return null
}

/**
 * 判断一个路径是否是"项目目录"
 * 标准：存在 .git / package.json / pyproject.toml / Cargo.toml / go.mod / pom.xml / .svn 之一
 */
export function looksLikeProject(p: string): boolean {
  try {
    if (!existsSync(p)) return false
    const s = statSync(p)
    if (!s.isDirectory()) return false
  } catch {
    return false
  }
  const markers = [
    '.git', 'package.json', 'pyproject.toml', 'setup.py',
    'Cargo.toml', 'go.mod', 'pom.xml', '.svn',
    'tsconfig.json', 'requirements.txt',
  ]
  return markers.some(mk => existsSync(join(p, mk)))
}

/**
 * 把项目路径转成稳定的目录名（hash）
 * 用 basename + 短 hash，便于人工查看目录
 */
export function projectKey(projectPath: string): string {
  const abs = resolve(projectPath).toLowerCase()
  let h = 5381
  for (let i = 0; i < abs.length; i++) {
    h = ((h << 5) + h + abs.charCodeAt(i)) | 0
  }
  const hash = (h >>> 0).toString(36)
  const base = basename(abs).replace(/[^\w\-]/g, '_').slice(0, 20) || 'root'
  return `${base}-${hash.slice(0, 8)}`
}

/** 项目记忆目录（不存在不创建，由调用方按需 mkdir） */
export function projectMemoryDir(projectPath: string): string {
  return join(PROJECTS_DIR, projectKey(projectPath))
}

/** 项目记忆文件路径 */
export function projectMemoryFile(projectPath: string): string {
  return join(projectMemoryDir(projectPath), 'memory.json')
}

/** 项目 embedding 数据库路径 */
export function projectEmbedDbPath(projectPath: string): string {
  return join(projectMemoryDir(projectPath), 'embeddings.db')
}
