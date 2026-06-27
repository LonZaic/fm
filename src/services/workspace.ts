// ════════════════════════════════════════════════════════════
// services/workspace.ts — 多项目管理(Workspace)
// ────────────────────────────────────────────────────────────
// 一个"项目" = 一个工作目录(cwd)。用户可能同时管多个项目,
// 每个会话创建时绑定当时的 cwd 作为 projectId,切换项目即:
//   1. 切换当前工作目录(chdir)
//   2. 过滤出该项目的会话(在 SessionPicker 里按项目分组)
//   3. 加载该项目的记忆/状态(.forgemeteor/ 下的文件)
//
// 持久化: ~/.forgemeteor/projects.json
//   {
//     current: "<abs path>",            // 当前项目
//     projects: {                        // 已知项目表
//       "<abs path>": { id, name, path, addedAt, lastUsed }
//     }
//   }
//
// projectId 规则: 复用 project-paths.ts 的 projectKey()
//   basename + 短 hash,稳定且可读(如 fm-cli-1a2b3c4d)
// ════════════════════════════════════════════════════════════
import { readFile, writeFile, mkdir, access } from 'fs/promises'
import { existsSync } from 'fs'
import { resolve, basename, sep } from 'path'
import { GLOBAL_DIR } from '../constants/config.js'
import { projectKey, looksLikeProject } from './project-paths.js'

// ─── 类型 ────────────────────────────────────────────────

export interface ProjectEntry {
  /** 稳定 ID(由 projectKey 生成),与 sessions.projectId 列对齐 */
  id: string
  /** 显示名(默认 basename,用户可改) */
  name: string
  /** 绝对路径(规范化后) */
  path: string
  /** 加入工作区的时间 */
  addedAt: number
  /** 最后切换到此项目的时间 */
  lastUsed: number
}

export interface WorkspaceState {
  /** 当前项目绝对路径(可能为空 = 未选项目) */
  current: string | null
  /** 已知项目表,键为规范化的绝对路径 */
  projects: Record<string, ProjectEntry>
}

// ─── 持久化路径 ──────────────────────────────────────────
const WORKSPACE_FILE = `${GLOBAL_DIR}/projects.json`

// ─── 内存缓存 ────────────────────────────────────────────
let state: WorkspaceState = createEmptyState()
let loaded = false

function createEmptyState(): WorkspaceState {
  return { current: null, projects: {} }
}

/** 规范化路径(绝对 + 小写比较,但保留原始大小写显示) */
function normalizePath(p: string): string {
  return resolve(p)
}

/** 把项目路径转成稳定 ID(复用 projectKey,与 sessions 表对齐) */
export function getProjectId(projectPath: string): string {
  return projectKey(projectPath)
}

/** 加载工作区状态(懒加载,只读一次磁盘) */
export async function loadWorkspace(): Promise<WorkspaceState> {
  if (loaded) return state
  loaded = true
  try {
    if (existsSync(WORKSPACE_FILE)) {
      const raw = await readFile(WORKSPACE_FILE, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<WorkspaceState>
      state = {
        current: parsed.current ?? null,
        projects: parsed.projects ?? {},
      }
    }
  } catch {
    // 文件损坏 → 重置,不抛(避免阻塞启动)
    state = createEmptyState()
  }
  // 首次启动: 把 cwd 注册为默认项目并设为 current
  if (!state.current) {
    const cwd = normalizePath(process.cwd())
    state.current = cwd
    if (!state.projects[cwd]) {
      registerProjectInternal(cwd)
    }
    await persist()
  }
  return state
}

/** 保存到磁盘 */
async function persist(): Promise<void> {
  try {
    if (!existsSync(GLOBAL_DIR)) {
      await mkdir(GLOBAL_DIR, { recursive: true })
    }
    await writeFile(WORKSPACE_FILE, JSON.stringify(state, null, 2), 'utf-8')
  } catch {
    // 写盘失败不抛,内存状态仍可用
  }
}

/** 内部注册(不持久化,由调用方决定) */
function registerProjectInternal(absPath: string, name?: string): ProjectEntry {
  const id = getProjectId(absPath)
  const now = Date.now()
  const entry: ProjectEntry = {
    id,
    name: name || basename(absPath) || absPath,
    path: absPath,
    addedAt: now,
    lastUsed: now,
  }
  state.projects[absPath] = entry
  return entry
}

// ─── 公共 API ────────────────────────────────────────────

/**
 * 列出所有已知项目(按 lastUsed 降序,最近用的排前面)
 */
export async function listProjects(): Promise<ProjectEntry[]> {
  await loadWorkspace()
  return Object.values(state.projects).sort((a, b) => b.lastUsed - a.lastUsed)
}

/**
 * 获取当前项目(启动时默认 = cwd)
 */
export async function getCurrentProject(): Promise<ProjectEntry | null> {
  await loadWorkspace()
  if (!state.current) return null
  return state.projects[state.current] ?? null
}

/**
 * 获取当前项目 ID(供 session 绑定用)
 * 没有 current 时回退到 process.cwd()
 */
export async function getCurrentProjectId(): Promise<string> {
  const cur = await getCurrentProject()
  const p = cur?.path || process.cwd()
  return getProjectId(p)
}

/**
 * 添加项目到工作区
 * - 路径不存在 → 抛错
 * - 已存在 → 更新 lastUsed,不重复加
 */
export async function addProject(projectPath: string, name?: string): Promise<ProjectEntry> {
  await loadWorkspace()
  const abs = normalizePath(projectPath)
  // 路径必须存在
  try {
    await access(abs)
  } catch {
    throw new Error(`项目路径不存在: ${abs}`)
  }
  // 已存在 → 更新名字和时间
  if (state.projects[abs]) {
    if (name) state.projects[abs]!.name = name
    state.projects[abs]!.lastUsed = Date.now()
    await persist()
    return state.projects[abs]!
  }
  // 新增
  const entry = registerProjectInternal(abs, name)
  await persist()
  return entry
}

/**
 * 切换当前项目
 * - 自动 chdir 到项目路径(让所有相对路径工具在该项目下工作)
 * - 更新 lastUsed
 * - 路径不存在或未注册 → 抛错
 *
 * 注意: chdir 是进程级副作用,调用方需明确知道这点。
 * 设计理由: fm-cli 大量工具用相对路径(基于 process.cwd()),
 * 切项目不 chdir 会导致文件写到错误位置。CC 也是这个模式。
 */
export async function switchProject(projectPath: string): Promise<ProjectEntry> {
  await loadWorkspace()
  const abs = normalizePath(projectPath)
  // 路径必须存在
  try {
    await access(abs)
  } catch {
    throw new Error(`项目路径不存在: ${abs}`)
  }
  // 未注册 → 自动注册(用户直接 switch 一个新路径也算加入)
  if (!state.projects[abs]) {
    registerProjectInternal(abs)
  }
  state.projects[abs]!.lastUsed = Date.now()
  state.current = abs
  // chdir 到项目路径
  try {
    process.chdir(abs)
  } catch (e) {
    throw new Error(`无法切换到项目目录 ${abs}: ${e instanceof Error ? e.message : String(e)}`)
  }
  await persist()
  return state.projects[abs]!
}

/**
 * 按 ID 或 name 或 path 模糊查找项目(给命令行用)
 * - 精确匹配 path
 * - 精确匹配 id
 * - 精确匹配 name
 * - 部分匹配 name(子串,大小写不敏感)
 */
export async function findProject(query: string): Promise<ProjectEntry | null> {
  await loadWorkspace()
  const projects = Object.values(state.projects)
  // 1. path 精确
  const byPath = projects.find(p => p.path === query || normalizePath(query) === p.path)
  if (byPath) return byPath
  // 2. id 精确
  const byId = projects.find(p => p.id === query)
  if (byId) return byId
  // 3. name 精确
  const byName = projects.find(p => p.name === query)
  if (byName) return byName
  // 4. name 子串(大小写不敏感)
  const q = query.toLowerCase()
  const bySub = projects.find(p => p.name.toLowerCase().includes(q))
  if (bySub) return bySub
  return null
}

/**
 * 移除项目(从工作区表里删,不删磁盘文件)
 * - 如果删的是 current → current 回退到 cwd
 */
export async function removeProject(projectPath: string): Promise<boolean> {
  await loadWorkspace()
  const abs = normalizePath(projectPath)
  if (!state.projects[abs]) return false
  delete state.projects[abs]
  if (state.current === abs) {
    state.current = normalizePath(process.cwd())
    // 若 cwd 不在表里,自动注册
    if (!state.projects[state.current]) {
      registerProjectInternal(state.current)
    }
  }
  await persist()
  return true
}

/**
 * 重命名项目(只改显示名,不改路径)
 */
export async function renameProject(projectPath: string, newName: string): Promise<ProjectEntry | null> {
  await loadWorkspace()
  const abs = normalizePath(projectPath)
  if (!state.projects[abs]) return null
  state.projects[abs]!.name = newName
  await persist()
  return state.projects[abs]!
}

/**
 * 从 sessions 表的 cwd 列回收项目(把历史会话涉及的目录都加进工作区)
 * 由 /project sync 调用,实现"会话即项目"的自动归集。
 */
export async function syncProjectsFromPaths(paths: string[]): Promise<number> {
  await loadWorkspace()
  let added = 0
  for (const p of paths) {
    if (!p) continue
    const abs = normalizePath(p)
    if (state.projects[abs]) continue
    // 路径必须存在且像项目
    if (!existsSync(abs)) continue
    if (!looksLikeProject(abs)) continue
    registerProjectInternal(abs)
    added++
  }
  if (added > 0) await persist()
  return added
}

/** 调试用: 重置工作区(只用于测试,生产代码勿调) */
export function _resetWorkspaceForTest(): void {
  state = createEmptyState()
  loaded = false
}
