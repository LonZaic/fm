// ════════════════════════════════════════════════════════════
// code-graph.ts — 代码语义图谱（静态分析）
// ════════════════════════════════════════════════════════════
// 用户强调：不要把整个项目塞给模型，而是先通过静态分析构建语义图谱
//   - 项目结构（目录树 + 文件用途）
//   - 依赖关系（import/require 之间的引用）
//   - 函数调用链（谁调用了谁）
//   - 符号表（导出的函数/类/变量 + 位置）
//
// 再根据当前任务精准检索最相关的代码片段
// 这样既省 token，又提高命中率
// ════════════════════════════════════════════════════════════
import { readFileSync, existsSync, readdirSync, statSync } from 'fs'
import { join, extname, relative, basename, dirname } from 'path'

// ─── 类型定义 ──────────────────────────────────────────────

export interface SymbolEntry {
  name: string             // 符号名
  kind: 'function' | 'class' | 'variable' | 'interface' | 'type' | 'const' | 'method' | 'import'
  filePath: string         // 所在文件
  line: number             // 行号
  exported: boolean        // 是否导出
  signature?: string       // 函数签名/类型签名
}

export interface DependencyEdge {
  from: string             // 引用方文件
  to: string               // 被引用文件
  symbol?: string          // 引用的符号名
  line: number             // 引用所在行
}

export interface CallEdge {
  caller: string           // 调用方函数名
  callee: string           // 被调用函数名
  callerFile: string       // 调用方所在文件
  calleeFile?: string      // 被调用方所在文件（如果能解析）
  line: number             // 调用所在行
}

export interface FileNode {
  path: string             // 相对路径
  ext: string              // 扩展名
  lines: number            // 行数
  purpose: string          // 推测的用途
  exports: string[]        // 导出的符号名
  imports: string[]        // 导入的文件路径
}

export interface CodeGraph {
  rootDir: string
  files: FileNode[]
  symbols: SymbolEntry[]
  dependencies: DependencyEdge[]
  callGraph: CallEdge[]
  builtAt: number
}

// ─── 支持的语言 ────────────────────────────────────────────

const SUPPORTED_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',  // JS/TS
  '.py',                                            // Python
  '.go',                                            // Go
  '.rs',                                            // Rust
  '.java',                                          // Java
  '.vue', '.svelte',                                // 前端框架
])

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt',
  '__pycache__', '.pytest_cache', 'target', '.cache',
  'coverage', '.vscode', '.idea', 'vendor',
])

// ─── 文件遍历 ──────────────────────────────────────────────

/** 递归收集所有源码文件 */
export function collectSourceFiles(rootDir: string): string[] {
  const result: string[] = []

  function walk(dir: string) {
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const entry of entries) {
      const full = join(dir, entry)
      let st: any
      try { st = statSync(full) } catch { continue }
      if (st.isDirectory()) {
        if (!IGNORE_DIRS.has(entry) && !entry.startsWith('.')) {
          walk(full)
        }
      } else if (st.isFile()) {
        const ext = extname(entry).toLowerCase()
        if (SUPPORTED_EXTS.has(ext)) {
          result.push(full)
        }
      }
    }
  }

  walk(rootDir)
  return result
}

// ─── 文件分析 ──────────────────────────────────────────────

/** 推测文件用途（根据路径和内容）*/
function inferPurpose(relPath: string, content: string): string {
  const lower = relPath.toLowerCase()
  const parts = relPath.split(/[/\\]/)

  // 按路径关键词
  if (lower.includes('test') || lower.includes('spec')) return '测试'
  if (lower.includes('route') || lower.includes('controller')) return '路由/控制器'
  if (lower.includes('model') || lower.includes('schema')) return '数据模型'
  if (lower.includes('component') || lower.includes('view')) return 'UI组件'
  if (lower.includes('util') || lower.includes('helper')) return '工具函数'
  if (lower.includes('config') || lower.includes('setting')) return '配置'
  if (lower.includes('middleware')) return '中间件'
  if (lower.includes('service') || lower.includes('api')) return '服务/API'
  if (lower.includes('hook')) return 'Hook'
  if (lower.includes('store') || lower.includes('state')) return '状态管理'
  if (lower.includes('type') || lower.includes('interface')) return '类型定义'
  if (parts.includes('bin') || basename(relPath).startsWith('index.')) return '入口'

  // 按内容关键词
  if (/export\s+default\s+function/i.test(content)) return '模块入口'
  if (/^#!/.test(content)) return '脚本'
  return '源码'
}

/** 分析单个文件，提取符号、导入、导出 */
function analyzeFile(filePath: string, rootDir: string): { node: FileNode; symbols: SymbolEntry[]; deps: DependencyEdge[]; calls: CallEdge[] } {
  const relPath = relative(rootDir, filePath).replace(/\\/g, '/')
  const ext = extname(filePath).toLowerCase()
  let content = ''
  try { content = readFileSync(filePath, 'utf-8') } catch { return { node: emptyNode(relPath, ext), symbols: [], deps: [], calls: [] } }

  const lines = content.split('\n')
  const node: FileNode = {
    path: relPath,
    ext,
    lines: lines.length,
    purpose: inferPurpose(relPath, content),
    exports: [],
    imports: [],
  }

  const symbols: SymbolEntry[] = []
  const deps: DependencyEdge[] = []
  const calls: CallEdge[] = []

  // ─── JS/TS 分析 ───
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'].includes(ext)) {
    analyzeJsTs(lines, relPath, node, symbols, deps, calls)
  }
  // ─── Python 分析 ───
  else if (ext === '.py') {
    analyzePython(lines, relPath, node, symbols, deps, calls)
  }
  // ─── Go 分析 ───
  else if (ext === '.go') {
    analyzeGo(lines, relPath, node, symbols, deps, calls)
  }
  // ─── Rust 分析 ───
  else if (ext === '.rs') {
    analyzeRust(lines, relPath, node, symbols, deps, calls)
  }

  return { node, symbols, deps, calls }
}

function emptyNode(path: string, ext: string): FileNode {
  return { path, ext, lines: 0, purpose: '未知', exports: [], imports: [] }
}

// ─── JS/TS 符号提取 ────────────────────────────────────────

function analyzeJsTs(
  lines: string[],
  relPath: string,
  node: FileNode,
  symbols: SymbolEntry[],
  deps: DependencyEdge[],
  calls: CallEdge[],
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const lineNo = i + 1

    // import/require 依赖
    const importMatch = line.match(/(?:import|from)\s+['"]([^'"]+)['"]/) ||
                        line.match(/require\(\s*['"]([^'"]+)['"]\s*\)/)
    if (importMatch) {
      const target = importMatch[1]!
      node.imports.push(target)
      deps.push({ from: relPath, to: target, line: lineNo })
    }

    // export function/const/class
    const exportFn = line.match(/export\s+(?:async\s+)?function\s+(\w+)/)
    if (exportFn) {
      const name = exportFn[1]!
      node.exports.push(name)
      symbols.push({
        name, kind: 'function', filePath: relPath, line: lineNo,
        exported: true,
        signature: line.trim(),
      })
      continue
    }

    const exportConst = line.match(/export\s+const\s+(\w+)/)
    if (exportConst) {
      const name = exportConst[1]!
      node.exports.push(name)
      symbols.push({
        name, kind: 'const', filePath: relPath, line: lineNo,
        exported: true, signature: line.trim(),
      })
      continue
    }

    const exportClass = line.match(/export\s+class\s+(\w+)/)
    if (exportClass) {
      const name = exportClass[1]!
      node.exports.push(name)
      symbols.push({
        name, kind: 'class', filePath: relPath, line: lineNo,
        exported: true, signature: line.trim(),
      })
      continue
    }

    // 非导出的 function/const/class
    const fn = line.match(/(?:async\s+)?function\s+(\w+)/)
    if (fn) {
      symbols.push({
        name: fn[1]!, kind: 'function', filePath: relPath, line: lineNo,
        exported: false, signature: line.trim(),
      })
    }

    const cls = line.match(/class\s+(\w+)/)
    if (cls) {
      symbols.push({
        name: cls[1]!, kind: 'class', filePath: relPath, line: lineNo,
        exported: false, signature: line.trim(),
      })
    }

    // interface / type
    const iface = line.match(/(?:export\s+)?interface\s+(\w+)/)
    if (iface) {
      symbols.push({
        name: iface[1]!, kind: 'interface', filePath: relPath, line: lineNo,
        exported: /export/.test(line), signature: line.trim(),
      })
    }

    const typeDef = line.match(/(?:export\s+)?type\s+(\w+)\s*=/)
    if (typeDef) {
      symbols.push({
        name: typeDef[1]!, kind: 'type', filePath: relPath, line: lineNo,
        exported: /export/.test(line), signature: line.trim(),
      })
    }

    // 函数调用（简单版：标识符( ）
    const callMatches = line.matchAll(/(\w+)\s*\(/g)
    for (const cm of callMatches) {
      const callee = cm[1]!
      // 跳过关键字
      if (['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new', 'await', 'async'].includes(callee)) continue
      calls.push({
        caller: '', // 调用方函数名需要更复杂的分析
        callee,
        callerFile: relPath,
        line: lineNo,
      })
    }
  }
}

// ─── Python 符号提取 ───────────────────────────────────────

function analyzePython(
  lines: string[],
  relPath: string,
  node: FileNode,
  symbols: SymbolEntry[],
  deps: DependencyEdge[],
  calls: CallEdge[],
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const lineNo = i + 1

    // import
    const imp = line.match(/^\s*(?:from\s+([\w.]+)\s+)?import\s+(.+)/)
    if (imp) {
      const target = imp[1] || imp[2]!
      node.imports.push(target)
      deps.push({ from: relPath, to: target, line: lineNo })
    }

    // def
    const def = line.match(/^\s*def\s+(\w+)\s*\(([^)]*)\)/)
    if (def) {
      symbols.push({
        name: def[1]!, kind: 'function', filePath: relPath, line: lineNo,
        exported: !/^\s/.test(line), signature: line.trim(),
      })
    }

    // class
    const cls = line.match(/^\s*class\s+(\w+)/)
    if (cls) {
      symbols.push({
        name: cls[1]!, kind: 'class', filePath: relPath, line: lineNo,
        exported: !/^\s/.test(line), signature: line.trim(),
      })
    }

    // 函数调用
    const callMatches = line.matchAll(/(\w+)\s*\(/g)
    for (const cm of callMatches) {
      const callee = cm[1]!
      if (['if', 'for', 'while', 'print', 'def', 'class', 'return', 'import', 'from'].includes(callee)) continue
      calls.push({ caller: '', callee, callerFile: relPath, line: lineNo })
    }
  }
}

// ─── Go 符号提取 ───────────────────────────────────────────

function analyzeGo(
  lines: string[],
  relPath: string,
  node: FileNode,
  symbols: SymbolEntry[],
  deps: DependencyEdge[],
  calls: CallEdge[],
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const lineNo = i + 1

    const imp = line.match(/^\s*import\s+"([^"]+)"/) || line.match(/^\s*"([^"]+)"/)
    if (imp) {
      node.imports.push(imp[1]!)
      deps.push({ from: relPath, to: imp[1]!, line: lineNo })
    }

    const fn = line.match(/^func\s+(?:\([^)]*\)\s+)?(\w+)\s*\(/)
    if (fn) {
      const name = fn[1]!
      const exported = /^[A-Z]/.test(name)
      symbols.push({
        name, kind: 'function', filePath: relPath, line: lineNo,
        exported, signature: line.trim(),
      })
      if (exported) node.exports.push(name)
    }

    const callMatches = line.matchAll(/(\w+)\s*\(/g)
    for (const cm of callMatches) {
      const callee = cm[1]!
      if (['if', 'for', 'switch', 'func', 'return', 'go', 'defer'].includes(callee)) continue
      calls.push({ caller: '', callee, callerFile: relPath, line: lineNo })
    }
  }
}

// ─── Rust 符号提取 ─────────────────────────────────────────

function analyzeRust(
  lines: string[],
  relPath: string,
  node: FileNode,
  symbols: SymbolEntry[],
  deps: DependencyEdge[],
  calls: CallEdge[],
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const lineNo = i + 1

    const imp = line.match(/^\s*use\s+([\w:]+)/)
    if (imp) {
      node.imports.push(imp[1]!)
      deps.push({ from: relPath, to: imp[1]!, line: lineNo })
    }

    const fn = line.match(/^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/)
    if (fn) {
      const name = fn[1]!
      const exported = /pub/.test(line)
      symbols.push({
        name, kind: 'function', filePath: relPath, line: lineNo,
        exported, signature: line.trim(),
      })
      if (exported) node.exports.push(name)
    }

    const callMatches = line.matchAll(/(\w+)\s*\(/g)
    for (const cm of callMatches) {
      const callee = cm[1]!
      if (['if', 'for', 'while', 'match', 'fn', 'return', 'let', 'pub'].includes(callee)) continue
      calls.push({ caller: '', callee, callerFile: relPath, line: lineNo })
    }
  }
}

// ════════════════════════════════════════════════════════════
// 构建完整图谱
// ════════════════════════════════════════════════════════════

/** 为项目构建代码语义图谱 */
export function buildCodeGraph(rootDir: string): CodeGraph {
  const files = collectSourceFiles(rootDir)
  const nodes: FileNode[] = []
  const allSymbols: SymbolEntry[] = []
  const allDeps: DependencyEdge[] = []
  const allCalls: CallEdge[] = []

  for (const f of files) {
    const { node, symbols, deps, calls } = analyzeFile(f, rootDir)
    nodes.push(node)
    allSymbols.push(...symbols)
    allDeps.push(...deps)
    allCalls.push(...calls)
  }

  return {
    rootDir,
    files: nodes,
    symbols: allSymbols,
    dependencies: allDeps,
    callGraph: allCalls,
    builtAt: Date.now(),
  }
}

// ════════════════════════════════════════════════════════════
// 图谱查询
// ════════════════════════════════════════════════════════════

/** 按符号名查找 */
export function findSymbol(graph: CodeGraph, name: string): SymbolEntry[] {
  const lower = name.toLowerCase()
  return graph.symbols.filter(s => s.name.toLowerCase() === lower)
}

/** 模糊查找符号 */
export function searchSymbols(graph: CodeGraph, query: string, limit: number = 20): SymbolEntry[] {
  const lower = query.toLowerCase()
  return graph.symbols
    .filter(s => s.name.toLowerCase().includes(lower))
    .slice(0, limit)
}

/** 查找谁调用了某个函数（反向调用链）*/
export function findCallers(graph: CodeGraph, funcName: string): CallEdge[] {
  return graph.callGraph.filter(c => c.callee === funcName)
}

/** 查找某个函数调用了哪些函数（正向调用链）*/
export function findCallees(graph: CodeGraph, funcName: string): CallEdge[] {
  // 简化版：找到函数定义所在行，然后扫描函数体内的调用
  const sym = graph.symbols.find(s => s.name === funcName)
  if (!sym) return []
  // 找到该函数定义后的调用（同一文件，行号大于定义行）
  return graph.callGraph.filter(c =>
    c.callerFile === sym.filePath && c.line > sym.line && c.line < sym.line + 200
  )
}

/** 查找文件的依赖（它引用了谁）*/
export function findDependencies(graph: CodeGraph, filePath: string): DependencyEdge[] {
  return graph.dependencies.filter(d => d.from === filePath)
}

/** 查找谁依赖了某个文件（反向依赖）*/
export function findDependents(graph: CodeGraph, filePath: string): DependencyEdge[] {
  // 模糊匹配：filePath 可能是相对路径，deps 里的 to 可能是模块名
  const base = basename(filePath).replace(extname(filePath), '')
  return graph.dependencies.filter(d =>
    d.to.includes(base) || d.to.includes(filePath)
  )
}

/** 按用途过滤文件 */
export function findFilesByPurpose(graph: CodeGraph, purpose: string): FileNode[] {
  return graph.files.filter(f => f.purpose === purpose)
}

// ════════════════════════════════════════════════════════════
// 图谱序列化（给 AI 看）
// ════════════════════════════════════════════════════════════

/** 生成图谱摘要（给 AI 的 system prompt 用）*/
export function summarizeGraph(graph: CodeGraph, maxTokens: number = 2000): string {
  const parts: string[] = []

  // 1. 项目结构概览
  parts.push(`# 项目结构（${graph.files.length} 个文件）`)
  const byPurpose: Record<string, number> = {}
  for (const f of graph.files) {
    byPurpose[f.purpose] = (byPurpose[f.purpose] || 0) + 1
  }
  parts.push(Object.entries(byPurpose).map(([k, v]) => `- ${k}: ${v} 个文件`).join('\n'))

  // 2. 入口文件（导出最多的文件）
  parts.push('\n# 关键文件（导出最多）')
  const topFiles = [...graph.files]
    .sort((a, b) => b.exports.length - a.exports.length)
    .slice(0, 10)
  for (const f of topFiles) {
    parts.push(`- ${f.path} (${f.purpose}, ${f.lines}行, 导出 ${f.exports.length} 个)`)
  }

  // 3. 导出的符号表（按文件分组）
  parts.push('\n# 导出符号表')
  const exportedSyms = graph.symbols.filter(s => s.exported)
  const byFile: Record<string, SymbolEntry[]> = {}
  for (const s of exportedSyms) {
    if (!byFile[s.filePath]) byFile[s.filePath] = []
    byFile[s.filePath]!.push(s)
  }
  for (const [file, syms] of Object.entries(byFile)) {
    parts.push(`## ${file}`)
    for (const s of syms.slice(0, 10)) {
      parts.push(`  - ${s.kind} ${s.name} (L${s.line})`)
    }
    if (syms.length > 10) parts.push(`  ... 还有 ${syms.length - 10} 个`)
  }

  // 4. 依赖关系摘要
  parts.push('\n# 依赖关系')
  const depCount: Record<string, number> = {}
  for (const d of graph.dependencies) {
    depCount[d.from] = (depCount[d.from] || 0) + 1
  }
  const topDeps = Object.entries(depCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
  for (const [file, count] of topDeps) {
    parts.push(`- ${file}: 依赖 ${count} 个模块`)
  }

  let result = parts.join('\n')
  // 粗略按 token 截断
  const maxChars = maxTokens * 4
  if (result.length > maxChars) {
    result = result.slice(0, maxChars) + '\n\n... [图谱已截断，使用 queryCodeGraph 查询更多细节]'
  }
  return result
}
