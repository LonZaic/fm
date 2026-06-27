// ════════════════════════════════════════════════════════════
// userPrefs — 用户个性化设置（称呼/ai名/休息提醒状态）
// ────────────────────────────────────────────────────────────
// 存储在 ~/.forgemeteor/user-prefs.json，独立于 config.json（避免污染核心配置校验）。
// /name /ainame 命令读写这里；buildSystemPrompt 注入到系统提示词。
// ════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { GLOBAL_DIR } from '../constants/config.ts'

const PREFS_FILE = join(GLOBAL_DIR, 'user-prefs.json')

export interface UserPrefs {
  /** AI 称呼用户的名字（/name 设置）。空 = 用默认"你" */
  userName: string
  /** 用户给 AI 起的名字（/ainame 设置）。空 = 用默认"ForgeMeteor" */
  aiName: string
  /** 上次活动时间戳（用于连续工作时长检测，休息模式用） */
  lastActiveAt: number
  /** 上次显示休息提醒的时间戳（避免反复弹，至少间隔 30 分钟） */
  lastRestHintAt: number
}

const DEFAULT_PREFS: UserPrefs = {
  userName: '',
  aiName: '',
  lastActiveAt: 0,
  lastRestHintAt: 0,
}

/** 读取用户偏好（文件不存在或损坏 → 返回默认值，绝不抛错） */
export function loadUserPrefs(): UserPrefs {
  try {
    if (!existsSync(PREFS_FILE)) return { ...DEFAULT_PREFS }
    const raw = readFileSync(PREFS_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return { ...DEFAULT_PREFS, ...parsed }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

/** 保存用户偏好（合并写） */
export function saveUserPrefs(patch: Partial<UserPrefs>): UserPrefs {
  const current = loadUserPrefs()
  const next = { ...current, ...patch }
  try {
    mkdirSync(GLOBAL_DIR, { recursive: true })
    writeFileSync(PREFS_FILE, JSON.stringify(next, null, 2), 'utf8')
  } catch {
    // 写失败不阻塞主流程
  }
  return next
}

/** 设置 AI 称呼用户的名字 */
export function setUserName(name: string): UserPrefs {
  return saveUserPrefs({ userName: name.trim() })
}

/** 设置用户给 AI 起的名字 */
export function setAiName(name: string): UserPrefs {
  return saveUserPrefs({ aiName: name.trim() })
}

/** 记录用户活动（每次输入/命令时调用，供休息模式计算连续时长） */
export function markUserActivity(): void {
  saveUserPrefs({ lastActiveAt: Date.now() })
}

/** 获取当前有效的称呼（空则返回 null，调用方用默认） */
export function getUserName(): string | null {
  const n = loadUserPrefs().userName
  return n || null
}

/** 获取当前有效的 AI 名字（空则返回 null） */
export function getAiName(): string | null {
  const n = loadUserPrefs().aiName
  return n || null
}
