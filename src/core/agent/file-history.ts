// ============================================================
// 文件历史快照 — 事务性文件操作的基础
// ============================================================
// 学自 Claude Code 的 fileHistory.ts，简化版。
//
// 核心思想:
//   1. 工具改文件前 → trackEdit() 备份原文件到 .forgemeteor/snapshots/
//   2. 每轮 AI 回合结束 → makeSnapshot() 给所有跟踪文件拍快照
//   3. 中断/出错 → rewindToSnapshot() 恢复到某个回合前的状态
//
// 与 safety.ts 的 backupFile() 区别:
//   backupFile 是单次备份，无版本、无关联消息、无法批量回滚
//   fileHistory 是版本化快照，按 messageId 分组，支持批量回滚
//
// 文件命名: {hash}@v{n} — 同文件多版本，去重
// ============================================================
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { readFile, writeFile, copyFile, mkdir, stat, unlink } from 'fs/promises'
import { join, dirname, basename, resolve } from 'path'

const SNAPSHOTS_DIR = join(process.cwd(), '.forgemeteor', 'snapshots')
const MAX_SNAPSHOTS = 100  // 最多保留 100 个快照（LRU 淘汰）

// ─── 类型 ──────────────────────────────────────────────────

export interface FileBackup {
  backupFileName: string | null  // null = 文件原本不存在（新建的）
  version: number
  backupTime: Date
}

export interface FileSnapshot {
  messageId: string  // 关联的消息 ID
  trackedFiles: Record<string, FileBackup>  // filePath → backup
  timestamp: Date
  summary?: string  // AI/工具摘要：这一版改了什么（用于 /back 显示）
}

export interface FileHistoryState {
  snapshots: FileSnapshot[]
  trackedFiles: Set<string>
  snapshotSequence: number  // 单调递增，即使旧快照被淘汰也累加
}

// ─── 状态管理 ──────────────────────────────────────────────

let state: FileHistoryState = {
  snapshots: [],
  trackedFiles: new Set(),
  snapshotSequence: 0,
}

/** 获取当前状态（只读视图） */
export function getFileHistoryState(): Readonly<FileHistoryState> {
  return state
}

/** 重置状态（新会话时调用） */
export function resetFileHistory(): void {
  state = {
    snapshots: [],
    trackedFiles: new Set(),
    snapshotSequence: 0,
  }
}

// ─── 内部工具 ──────────────────────────────────────────────

function ensureSnapshotsDir(): void {
  if (!existsSync(SNAPSHOTS_DIR)) {
    mkdirSync(SNAPSHOTS_DIR, { recursive: true })
  }
}

function mkdirSync(path: string, opts?: any): void {
  // 同步版本兜底（避免顶层 await）
  if (!existsSync(path)) {
    const { mkdirSync: ms } = require('fs')
    ms(path, { recursive: true })
  }
}

/** 计算文件内容的 hash，用于备份文件名去重 */
async function fileHash(filePath: string): Promise<string> {
  const content = await readFile(filePath)
  return createHash('sha256').update(content).digest('hex').slice(0, 16)
}

/** 备份文件路径: {hash}@v{n} */
function backupPath(hash: string, version: number): string {
  return join(SNAPSHOTS_DIR, `${hash}@v${version}`)
}

/**
 * 创建文件备份
 * - 文件不存在 → 返回 { backupFileName: null }
 * - 文件存在 → 复制到 {hash}@v{n}
 */
async function createBackup(filePath: string, version: number): Promise<FileBackup> {
  if (!existsSync(filePath)) {
    return { backupFileName: null, version, backupTime: new Date() }
  }

  const hash = await fileHash(filePath)
  const bPath = backupPath(hash, version)

  // 同内容已备份过 → 复用（去重）
  if (!existsSync(bPath)) {
    ensureSnapshotsDir()
    await copyFile(filePath, bPath)
  }

  return { backupFileName: bPath, version, backupTime: new Date() }
}

/** 检查原文件是否和备份不同（mtime + 内容双重检查） */
async function isFileChanged(filePath: string, backupFileName: string): Promise<boolean> {
  if (!existsSync(filePath)) return true  // 原文件没了 → 变了
  if (!existsSync(backupFileName)) return true  // 备份没了 → 保守认为变了

  try {
    const [origStat, backupStat] = await Promise.all([stat(filePath), stat(backupFileName)])
    // mtime 不同 → 可能变了（还要看内容）
    if (origStat.mtimeMs === backupStat.mtimeMs && origStat.size === backupStat.size) {
      return false
    }
    // 内容比较
    const [orig, backup] = await Promise.all([
      readFile(filePath, 'utf-8'),
      readFile(backupFileName, 'utf-8'),
    ])
    return orig !== backup
  } catch {
    return true
  }
}

// ─── 核心 API ──────────────────────────────────────────────

/**
 * 跟踪文件改动 — 工具改文件前调用
 *
 * 必须在文件被修改之前调用，这样才能保存修改前的内容。
 * 如果文件已经在当前快照中被跟踪，跳过（避免覆盖 v1 备份）。
 *
 * @param filePath  要修改的文件绝对路径
 * @param messageId 当前消息 ID（用于关联快照）
 */
export async function trackFileEdit(filePath: string, messageId: string): Promise<void> {
  const normalizedPath = resolve(filePath)

  // 检查是否已在最新快照中跟踪
  const mostRecent = state.snapshots.at(-1)
  if (!mostRecent) {
    // 没有快照 → 创建一个空的
    state.snapshots.push({
      messageId,
      trackedFiles: {},
      timestamp: new Date(),
    })
  }

  const current = state.snapshots.at(-1)!
  if (current.trackedFiles[normalizedPath]) {
    // 已跟踪 → 不覆盖 v1 备份
    return
  }

  // 备份原文件
  let backup: FileBackup
  try {
    backup = await createBackup(normalizedPath, 1)
  } catch {
    return  // 备份失败不阻塞工具执行
  }

  // 提交到状态
  current.trackedFiles[normalizedPath] = backup
  state.trackedFiles.add(normalizedPath)
}

/**
 * 拍快照 — 每轮 AI 回合结束时调用
 *
 * 给所有已跟踪文件拍一个新快照，关联到 messageId。
 * 后续可以用 rewindToSnapshot(messageId) 恢复到这个点。
 *
 * @param messageId 当前回合的消息 ID
 * @param summary   本轮改动摘要（用于 /back 显示，如"写入 src/app.tsx · 执行 npm test"）
 */
export async function makeSnapshot(messageId: string, summary?: string): Promise<void> {
  const mostRecent = state.snapshots.at(-1)
  if (!mostRecent) return

  const trackedFileBackups: Record<string, FileBackup> = {}

  // 并行备份所有跟踪文件
  await Promise.all(
    Array.from(state.trackedFiles, async (filePath) => {
      try {
        const lastBackup = mostRecent.trackedFiles[filePath]
        const nextVersion = lastBackup ? lastBackup.version + 1 : 1

        // 文件不存在 → 标记为 null
        if (!existsSync(filePath)) {
          trackedFileBackups[filePath] = {
            backupFileName: null,
            version: nextVersion,
            backupTime: new Date(),
          }
          return
        }

        // 文件没变 → 复用上次备份
        if (lastBackup?.backupFileName && !await isFileChanged(filePath, lastBackup.backupFileName)) {
          trackedFileBackups[filePath] = lastBackup
          return
        }

        // 文件变了 → 新备份
        trackedFileBackups[filePath] = await createBackup(filePath, nextVersion)
      } catch {
        // 单个文件备份失败不影响其他
      }
    }),
  )

  // 继承未处理的文件
  for (const filePath of state.trackedFiles) {
    if (filePath in trackedFileBackups) continue
    const inherited = mostRecent.trackedFiles[filePath]
    if (inherited) trackedFileBackups[filePath] = inherited
  }

  // 添加新快照
  const newSnapshot: FileSnapshot = {
    messageId,
    trackedFiles: trackedFileBackups,
    timestamp: new Date(),
    summary,
  }

  state.snapshots.push(newSnapshot)
  state.snapshotSequence++

  // LRU 淘汰
  if (state.snapshots.length > MAX_SNAPSHOTS) {
    state.snapshots = state.snapshots.slice(-MAX_SNAPSHOTS)
  }
}

/**
 * 回滚到某个快照 — 中断/出错时调用
 *
 * 把所有跟踪文件恢复到指定 messageId 对应快照的状态。
 * - 文件在快照中存在 → 恢复内容
 * - 文件在快照中是 null（原本不存在）→ 删除
 * - 文件在快照后新建 → 删除
 *
 * @param messageId 要回滚到的消息 ID
 * @returns 实际恢复的文件列表
 */
export async function rewindToSnapshot(messageId: string): Promise<string[]> {
  const targetSnapshot = state.snapshots.findLast?.(
    s => s.messageId === messageId,
  ) || [...state.snapshots].reverse().find(s => s.messageId === messageId)

  if (!targetSnapshot) {
    throw new Error(`快照未找到: ${messageId}`)
  }

  const changed: string[] = []

  for (const filePath of state.trackedFiles) {
    try {
      const targetBackup = targetSnapshot.trackedFiles[filePath]

      // 快照后新建的文件 → 删除
      if (!targetBackup) {
        if (existsSync(filePath)) {
          await unlink(filePath)
          changed.push(filePath)
        }
        continue
      }

      // 快照中文件不存在 → 删除
      if (targetBackup.backupFileName === null) {
        if (existsSync(filePath)) {
          await unlink(filePath)
          changed.push(filePath)
        }
        continue
      }

      // 快照中文件存在 → 恢复内容
      if (await isFileChanged(filePath, targetBackup.backupFileName)) {
        await copyFile(targetBackup.backupFileName, filePath)
        changed.push(filePath)
      }
    } catch {
      // 单个文件恢复失败不影响其他
    }
  }

  return changed
}

/**
 * 回滚到最近一个快照 — 中断时便捷调用
 * @returns 恢复的文件列表，空数组表示没有可回滚的
 */
export async function rewindToLatest(): Promise<string[]> {
  if (state.snapshots.length < 2) return []
  // 回滚到倒数第二个快照（倒数第一个是当前回合的）
  const target = state.snapshots[state.snapshots.length - 2]
  return rewindToSnapshot(target.messageId)
}

/**
 * 丢弃未提交的改动 — 工具执行失败时调用
 *
 * 把指定文件恢复到最近快照的状态（单文件版本，比 rewindToLatest 更轻量）
 */
export async function discardFileChanges(filePath: string): Promise<boolean> {
  const normalizedPath = resolve(filePath)
  const mostRecent = state.snapshots.at(-1)
  if (!mostRecent) return false

  const backup = mostRecent.trackedFiles[normalizedPath]
  if (!backup) return false

  // 文件原本不存在 → 删除当前文件
  if (backup.backupFileName === null) {
    if (existsSync(normalizedPath)) {
      try {
        await unlink(normalizedPath)
        return true
      } catch {
        return false
      }
    }
    return false
  }

  // 恢复到备份内容
  try {
    if (await isFileChanged(normalizedPath, backup.backupFileName)) {
      await copyFile(backup.backupFileName, normalizedPath)
    }
    return true
  } catch {
    return false
  }
}

/**
 * 检查是否可以回滚到某个消息
 */
export function canRestore(messageId: string): boolean {
  return state.snapshots.some(s => s.messageId === messageId)
}

/**
 * 获取所有快照列表（调试/UI 用）
 */
export function listSnapshots(): Array<{ messageId: string; timestamp: Date; fileCount: number; summary?: string }> {
  return state.snapshots.map(s => ({
    messageId: s.messageId,
    timestamp: s.timestamp,
    fileCount: Object.keys(s.trackedFiles).length,
    summary: s.summary,
  }))
}
