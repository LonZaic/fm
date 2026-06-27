// ════════════════════════════════════════════════════════════
// /map — 可视化代码图谱：把项目依赖关系画成终端地图
// ════════════════════════════════════════════════════════════
// 命令：
//   /map              项目结构总览（按用途分组 + 关键 hub 文件）
//   /map hub          依赖度最高的文件（被引用最多的 = 项目核心）
//   /map deps <file>  某文件依赖了谁（正向依赖）
//   /map callers <f>  谁依赖了某文件（反向依赖，改动影响面）
//   /map changes      结合 git status 高亮改动文件 + 受影响节点
//
// 设计：把"代码理解"从"读文件"升级成"看地图"。
// hub 文件 = 项目骨架，改动前先看影响面。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts'
import type { CodeGraph, FileNode } from '../services/code-graph.ts'
import { buildCodeGraph, findDependencies, findDependents } from '../services/code-graph.ts'
import { execSync } from 'node:child_process'

// ─── 图谱缓存（避免每次 /map 重新扫描整个项目）────────────
let cachedGraph: CodeGraph | null = null
let cacheKey = '' // rootDir + mtime 标记

/** 获取（或构建）代码图谱，带缓存 */
function getGraph(rootDir: string): CodeGraph {
  // 简单缓存：同一 rootDir 复用（项目结构不会频繁变）
  if (cachedGraph && cacheKey === rootDir) return cachedGraph
  cachedGraph = buildCodeGraph(rootDir)
  cacheKey = rootDir
  return cachedGraph
}

/** 强制重建（/map refresh 用） */
function refreshGraph(rootDir: string): CodeGraph {
  cachedGraph = null
  cacheKey = ''
  return getGraph(rootDir)
}

// ─── 渲染辅助 ────────────────────────────────────────────

const PURPOSE_ICON: Record<string, string> = {
  '入口': '🚪',
  '路由/控制器': '🛰',
  '服务/API': '🔌',
  '数据模型': '🗄',
  'UI组件': '🎨',
  '状态管理': '📦',
  '工具函数': '🔧',
  '配置': '⚙',
  '中间件': '⛓',
  'Hook': '🪝',
  '类型定义': '📐',
  '测试': '🧪',
  '源码': '📄',
  '脚本': '📜',
  '模块入口': '📥',
  '未知': '❓',
}

/** 按用途分组统计 */
function renderOverview(graph: CodeGraph): string {
  const byPurpose = new Map<string, { count: number; lines: number }>()
  for (const f of graph.files) {
    const e = byPurpose.get(f.purpose) || { count: 0, lines: 0 }
    e.count++
    e.lines += f.lines
    byPurpose.set(f.purpose, e)
  }

  const totalLines = graph.files.reduce((s, f) => s + f.lines, 0)
  const header =
    `🗺 代码图谱: ${graph.rootDir}\n` +
    `   ${graph.files.length} 文件 · ${totalLines.toLocaleString()} 行 · ${graph.symbols.length} 符号 · ${graph.dependencies.length} 依赖\n` +
    `   构建于 ${new Date(graph.builtAt).toLocaleTimeString()}\n\n` +
    `按用途分组:`

  const rows = [...byPurpose.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([purpose, e]) => {
      const icon = PURPOSE_ICON[purpose] || '📄'
      const avg = e.count > 0 ? Math.round(e.lines / e.count) : 0
      return `  ${icon} ${purpose.padEnd(10)} ${String(e.count).padStart(4)} 个  ${e.lines.toLocaleString().padStart(7)} 行  (avg ${avg})`
    })
    .join('\n')

  return header + '\n' + rows + '\n\n用 /map hub 看核心文件 · /map deps <file> 看依赖 · /map changes 看改动影响'
}

/** hub 文件：被依赖次数最多的 = 项目骨架 */
function renderHubs(graph: CodeGraph, limit = 15): string {
  // 统计每个文件被多少其他文件依赖
  const dependentsCount = new Map<string, number>()
  for (const d of graph.dependencies) {
    // 把 import target 归一化到文件名（去掉扩展名和路径）
    const target = normalizeImportTarget(d.to)
    dependentsCount.set(target, (dependentsCount.get(target) || 0) + 1)
  }

  // 也统计每个文件导出多少（导出多 = 接口面大 = 关键）
  const byExports = new Map<string, number>()
  for (const f of graph.files) {
    byExports.set(f.path, f.exports.length)
  }

  // 综合分：被依赖次数 * 2 + 导出数
  const scored = graph.files
    .map(f => {
      const base = f.path.replace(/\.[^.]+$/, '')
      const deps = dependentsCount.get(base) || dependentsCount.get(f.path) || 0
      const score = deps * 2 + f.exports.length
      return { file: f, deps, exports: f.exports.length, score }
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  if (scored.length === 0) {
    return '未发现 hub 文件（项目可能没有显式 import 关系）'
  }

  const maxScore = scored[0]!.score
  const header = `🧭 项目核心文件（按"被依赖×2 + 导出数"排序）\n   分数越高 = 改动影响面越大，改动前务必看 /map callers\n`
  const rows = scored.map((x, i) => {
    const bar = '█'.repeat(Math.max(1, Math.round((x.score / maxScore) * 20)))
    return `  [${String(i).padStart(2)}] ${bar.padEnd(22)} ${x.file.path.padEnd(30)} 分${String(x.score).padStart(3)} (被依赖 ${x.deps}·导出 ${x.exports})`
  }).join('\n')
  return header + rows
}

/** 把 import target 归一化（./foo/bar → bar）*/
function normalizeImportTarget(target: string): string {
  // 去掉 ./ ../ 前缀和扩展名
  let t = target.replace(/^\.{1,2}\//, '').replace(/\.[^.]+$/, '')
  // 取最后一段（模块名）
  const parts = t.split(/[/\\]/)
  return parts[parts.length - 1] || t
}

/** 模糊匹配文件（用户输入可能不完整）*/
function fuzzyFindFile(graph: CodeGraph, query: string): FileNode | null {
  // 精确匹配
  const exact = graph.files.find(f => f.path === query)
  if (exact) return exact
  // basename 匹配
  const base = query.replace(/\\/g, '/').split('/').pop()!
  const byBase = graph.files.find(f => f.path.endsWith(base))
  if (byBase) return byBase
  // 包含匹配
  const includes = graph.files.find(f => f.path.includes(query))
  return includes || null
}

/** 渲染某文件的正向依赖 */
function renderDeps(graph: CodeGraph, file: FileNode): string {
  const deps = findDependencies(graph, file.path)
  const header = `📤 ${file.path} 依赖了 ${deps.length} 个模块:\n`
  if (deps.length === 0) return header + '  (无外部依赖)'
  const rows = deps.map(d => `  └─ ${d.to}${d.symbol ? ` (用 ${d.symbol})` : ''}  L${d.line}`).join('\n')
  return header + rows
}

/** 渲染某文件的反向依赖（谁依赖了它 = 改动影响面）*/
function renderCallers(graph: CodeGraph, file: FileNode): string {
  const callers = findDependents(graph, file.path)
  const header = `🎯 ${file.path} 被 ${callers.length} 个文件依赖（改动影响面）:\n`
  if (callers.length === 0) return header + '  (无反向依赖，改动相对安全)'
  const rows = callers.map(d => `  └─ ${d.from}${d.symbol ? ` (用 ${d.symbol})` : ''}  L${d.line}`).join('\n')
  return header + rows
}

/** 结合 git status 高亮改动文件 + 受影响节点 */
function renderChanges(graph: CodeGraph, cwd: string): string {
  let changed: string[] = []
  try {
    const out = execSync('git status --porcelain', { cwd, encoding: 'utf-8', timeout: 5000 })
    changed = out.split('\n').filter(Boolean).map(l => l.slice(3).trim().split(/\s+/)[0]!)
  } catch {
    return '⚠ 无法读取 git status（非 git 仓库或 git 不可用）'
  }
  if (changed.length === 0) return '✓ 工作区干净，无改动文件'

  const header = `🔄 ${changed.length} 个改动文件 + 受影响节点（改动影响面分析）:\n\n`
  const rows: string[] = []
  for (const c of changed) {
    const file = fuzzyFindFile(graph, c)
    rows.push(`  ✏ ${c}`)
    if (file) {
      const callers = findDependents(graph, file.path)
      if (callers.length > 0) {
        const impacted = callers.slice(0, 8).map(d => `     ⚠ ${d.from}`).join('\n')
        rows.push(impacted)
        if (callers.length > 8) rows.push(`     ... 还有 ${callers.length - 8} 个受影响文件`)
      } else {
        rows.push('     ✓ 无反向依赖')
      }
    }
  }
  return header + rows.join('\n')
}

// ─── 命令处理 ────────────────────────────────────────────

export const mapCommand: CommandDef = {
  name: 'map',
  description: '可视化代码图谱（项目依赖地图，hub 文件，改动影响面）',
  handler: async (ctx: CommandContext) => {
    const cwd = process.cwd()
    const sub = ctx.args[0] ?? ''
    const arg1 = ctx.args[1]

    // /map refresh
    if (sub === 'refresh') {
      const g = refreshGraph(cwd)
      ctx.store?.addSystemCard(`✓ 已重建图谱: ${g.files.length} 文件 · ${g.symbols.length} 符号`)
      return
    }

    const graph = getGraph(cwd)

    // /map hub
    if (sub === 'hub') {
      ctx.store?.addSystemCard(renderHubs(graph))
      return
    }

    // /map changes
    if (sub === 'changes') {
      ctx.store?.addSystemCard(renderChanges(graph, cwd))
      return
    }

    // /map deps <file>
    if (sub === 'deps' && arg1) {
      const file = fuzzyFindFile(graph, arg1)
      if (!file) {
        ctx.store?.addErrorCard(`找不到文件: ${arg1}（用 /map 看所有文件路径）`)
        return
      }
      ctx.store?.addSystemCard(renderDeps(graph, file))
      return
    }

    // /map callers <file>
    if (sub === 'callers' && arg1) {
      const file = fuzzyFindFile(graph, arg1)
      if (!file) {
        ctx.store?.addErrorCard(`找不到文件: ${arg1}（用 /map 看所有文件路径）`)
        return
      }
      ctx.store?.addSystemCard(renderCallers(graph, file))
      return
    }

    // /map <file> — 默认显示该文件的依赖+被依赖
    if (sub && !['hub', 'changes', 'refresh'].includes(sub)) {
      const file = fuzzyFindFile(graph, sub)
      if (file) {
        ctx.store?.addSystemCard(renderDeps(graph, file) + '\n\n' + renderCallers(graph, file))
        return
      }
    }

    // /map — 默认总览
    ctx.store?.addSystemCard(
      renderOverview(graph) + '\n\n用法:\n' +
      '  /map              项目结构总览\n' +
      '  /map hub          核心文件（被依赖最多）\n' +
      '  /map <file>       某文件的依赖 + 被依赖\n' +
      '  /map deps <file>  正向依赖\n' +
      '  /map callers <f>  反向依赖（改动影响面）\n' +
      '  /map changes      git 改动 + 受影响节点\n' +
      '  /map refresh      强制重建图谱',
    )
  },
}
