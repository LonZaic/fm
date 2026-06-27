// ════════════════════════════════════════════════════════════
// code-rag.ts — 基于语义图谱的精准代码检索
// ════════════════════════════════════════════════════════════
// 用户强调：不是把整个项目塞给模型，而是先通过静态分析构建语义图谱，
// 再根据当前任务精准检索最相关的代码片段。
//
// 检索策略（多路召回 + 排序）：
//   1. 关键词匹配：从任务描述提取关键词，匹配符号名/文件名
//   2. 路径匹配：任务描述中的路径直接定位
//   3. 用途匹配：任务类型（修bug/加功能）匹配文件用途
//   4. 调用链扩展：找到关键符号后，扩展其调用方/被调用方
//   5. 依赖扩展：找到关键文件后，扩展其依赖和被依赖
//
// 最后按相关度排序，返回 top-K 代码片段
// ════════════════════════════════════════════════════════════
import { readFileSync } from 'fs'
import { join, basename } from 'path'
import type { CodeGraph, FileNode, SymbolEntry } from './code-graph.ts'
import {
  findSymbol, searchSymbols, findCallers, findCallees,
  findDependencies, findDependents, findFilesByPurpose,
} from './code-graph.ts'

// ─── 类型 ──────────────────────────────────────────────────

export interface CodeSnippet {
  filePath: string
  startLine: number
  endLine: number
  content: string
  relevance: number       // 0~1 相关度
  reason: string          // 为什么检索到这个片段
}

export interface RetrievalResult {
  snippets: CodeSnippet[]
  graphSummary: string    // 图谱摘要
  relatedSymbols: SymbolEntry[]
  relatedFiles: FileNode[]
}

// ─── 关键词提取 ────────────────────────────────────────────

/** 从任务描述中提取关键词 */
function extractKeywords(task: string): string[] {
  // 去停用词
  const stopWords = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should',
    'could', 'may', 'might', 'must', 'can', 'this', 'that', 'these', 'those',
    'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
    '的', '了', '是', '在', '有', '和', '与', '或', '但', '如果', '因为', '所以',
    '给', '把', '被', '让', '使', '到', '从', '向', '对', '为', '按', '照',
    '这', '那', '些', '个', '种', '样', '么', '什', '么', '怎', '么', '为', '什', '么',
    '帮', '我', '你', '他', '她', '它',
    'fix', 'add', 'update', 'remove', 'delete', 'create', 'make', 'get', 'set',
    '修改', '添加', '更新', '删除', '创建', '修复', '实现', '完成', '检查', '查看',
  ])

  // 中英文语义映射（中文业务词 → 英文符号词根）
  const cnToEn: Record<string, string[]> = {
    '登录': ['login', 'signin', 'auth'],
    '注册': ['register', 'signup'],
    '密码': ['password', 'pwd'],
    '加密': ['hash', 'crypto', 'encrypt'],
    '哈希': ['hash'],
    '验证': ['validate', 'verify', 'check'],
    '邮箱': ['email', 'mail'],
    '用户': ['user'],
    '数据库': ['database', 'db'],
    '路由': ['route', 'router'],
    '配置': ['config', 'configuration'],
    '令牌': ['token'],
    '重置': ['reset'],
    '服务': ['service'],
    '工具': ['util', 'util'],
    '输入': ['input'],
    '输出': ['output'],
    '错误': ['error', 'fail'],
    '异常': ['exception', 'error'],
    '请求': ['request', 'req'],
    '响应': ['response', 'res'],
    '会话': ['session'],
    '权限': ['permission', 'auth'],
  }

  // 提取标识符（驼峰/下划线/连字符）
  const identifiers = task.match(/[a-zA-Z][a-zA-Z0-9_]*|[a-zA-Z]+-[a-zA-Z]+/g) || []
  // 提取中文词（简单按字分组）
  const chinese = task.match(/[\u4e00-\u9fa5]+/g) || []

  const keywords = new Set<string>()
  for (const id of identifiers) {
    const lower = id.toLowerCase()
    if (!stopWords.has(lower) && id.length > 1) {
      keywords.add(lower)
    }
  }
  for (const cn of chinese) {
    // 中文按 2-3 字滑窗
    for (let i = 0; i < cn.length - 1; i++) {
      const bigram = cn.slice(i, i + 2)
      keywords.add(bigram)
      // 语义映射：中文词 → 英文词根
      if (cnToEn[bigram]) {
        for (const en of cnToEn[bigram]) {
          keywords.add(en)
        }
      }
    }
    // 也尝试整个中文词的映射（如"数据库"是3字词）
    if (cnToEn[cn]) {
      for (const en of cnToEn[cn]) {
        keywords.add(en)
      }
    }
  }

  return Array.from(keywords)
}

/** 从任务描述中提取文件路径 */
function extractPaths(task: string): string[] {
  const paths: string[] = []
  // 匹配常见路径模式
  const patterns = [
    /[\w./\\-]+\.\w{1,10}/g,           // file.ext
    /(?:src|lib|app|api|components?|utils?|hooks?|services?|routes?|models?|views?|pages?)[/\\][\w./\\-]+/g, // src/xxx
  ]
  for (const p of patterns) {
    const matches = task.match(p) || []
    for (const m of matches) {
      if (m.length > 2 && !m.startsWith('http')) {
        paths.push(m.replace(/\\/g, '/'))
      }
    }
  }
  return paths
}

// ─── 多路召回 ──────────────────────────────────────────────

/** 路径召回：任务描述中的路径直接匹配文件 */
function recallByPath(graph: CodeGraph, paths: string[]): CodeSnippet[] {
  const results: CodeSnippet[] = []
  for (const p of paths) {
    const file = graph.files.find(f =>
      f.path === p || f.path.endsWith(p) || f.path.includes(p)
    )
    if (file) {
      results.push({
        filePath: file.path,
        startLine: 1,
        endLine: Math.min(file.lines, 100),
        content: readFileSnippet(join(graph.rootDir, file.path), 1, Math.min(file.lines, 100)),
        relevance: 1.0,
        reason: `任务描述中提到了路径 ${p}`,
      })
    }
  }
  return results
}

/** 关键词召回：匹配符号名和文件名 */
function recallByKeywords(graph: CodeGraph, keywords: string[]): { snippets: CodeSnippet[]; symbols: SymbolEntry[] } {
  const snippets: CodeSnippet[] = []
  const matchedSymbols: SymbolEntry[] = []
  const seenFiles = new Set<string>()

  for (const kw of keywords) {
    // 1. 匹配符号名
    const syms = searchSymbols(graph, kw, 5)
    for (const s of syms) {
      matchedSymbols.push(s)
      const key = `${s.filePath}:${s.line}`
      if (seenFiles.has(key)) continue
      seenFiles.add(key)

      // 读取符号周围的代码（前后 20 行）
      const startLine = Math.max(1, s.line - 5)
      const endLine = s.line + 40
      const content = readFileSnippet(join(graph.rootDir, s.filePath), startLine, endLine)
      if (content) {
        snippets.push({
          filePath: s.filePath,
          startLine,
          endLine,
          content,
          relevance: 0.8,
          reason: `符号 ${s.name} (${s.kind}) 匹配关键词 "${kw}"`,
        })
      }
    }

    // 2. 匹配文件名（如 "route" 匹配 userRoutes.ts）
    if (kw.length >= 3) {
      for (const file of graph.files) {
        const fileName = file.path.split('/').pop() || ''
        const fileNameBase = fileName.replace(/\.\w+$/, '').toLowerCase()
        if (fileNameBase.includes(kw)) {
          const key = `${file.path}:1`
          if (seenFiles.has(key)) continue
          seenFiles.add(key)
          const content = readFileSnippet(join(graph.rootDir, file.path), 1, Math.min(file.lines, 60))
          if (content) {
            snippets.push({
              filePath: file.path,
              startLine: 1,
              endLine: Math.min(file.lines, 60),
              content,
              relevance: 0.7,
              reason: `文件名 ${fileName} 匹配关键词 "${kw}"`,
            })
          }
        }
      }
    }
  }

  return { snippets, symbols: matchedSymbols }
}

/** 用途召回：根据任务类型匹配文件用途 */
function recallByPurpose(graph: CodeGraph, task: string): CodeSnippet[] {
  const snippets: CodeSnippet[] = []
  const lower = task.toLowerCase()

  const purposeMap: { pattern: RegExp; purpose: string }[] = [
    { pattern: /bug|错误|问题|报错|异常|fix|error|issue|crash/, purpose: '源码' },
    { pattern: /test|测试|spec/, purpose: '测试' },
    { pattern: /api|接口|endpoint|route/, purpose: '路由/控制器' },
    { pattern: /ui|界面|组件|component|page|view/, purpose: 'UI组件' },
    { pattern: /model|数据|schema|数据库/, purpose: '数据模型' },
    { pattern: /config|配置/, purpose: '配置' },
  ]

  for (const { pattern, purpose } of purposeMap) {
    if (pattern.test(lower)) {
      const files = findFilesByPurpose(graph, purpose).slice(0, 3)
      for (const f of files) {
        snippets.push({
          filePath: f.path,
          startLine: 1,
          endLine: Math.min(f.lines, 50),
          content: readFileSnippet(join(graph.rootDir, f.path), 1, Math.min(f.lines, 50)),
          relevance: 0.5,
          reason: `文件用途为"${purpose}"，匹配任务类型`,
        })
      }
    }
  }

  return snippets
}

/** 调用链扩展：找到关键符号后，扩展其调用方/被调用方 */
function expandByCallChain(graph: CodeGraph, symbols: SymbolEntry[]): CodeSnippet[] {
  const snippets: CodeSnippet[] = []
  const seen = new Set<string>()

  for (const sym of symbols.slice(0, 5)) { // 只扩展前5个符号
    // 反向调用链：谁调用了这个符号
    const callers = findCallers(graph, sym.name)
    for (const c of callers.slice(0, 3)) {
      const key = `${c.callerFile}:${c.line}`
      if (seen.has(key)) continue
      seen.add(key)
      const content = readFileSnippet(join(graph.rootDir, c.callerFile), Math.max(1, c.line - 5), c.line + 15)
      if (content) {
        snippets.push({
          filePath: c.callerFile,
          startLine: Math.max(1, c.line - 5),
          endLine: c.line + 15,
          content,
          relevance: 0.6,
          reason: `调用了 ${sym.name}（调用链扩展）`,
        })
      }
    }

    // 正向调用链：这个符号调用了什么
    const callees = findCallees(graph, sym.name)
    for (const c of callees.slice(0, 5)) {
      // 1. 读取被调用方的定义（calleeFile）— 优先级更高，这是"发现遗漏依赖"的关键
      const calleeSym = findSymbol(graph, c.callee)[0]
      if (calleeSym && calleeSym.filePath !== sym.filePath) {
        const defKey = `${calleeSym.filePath}:${calleeSym.line}`
        if (!seen.has(defKey)) {
          seen.add(defKey)
          const defContent = readFileSnippet(
            join(graph.rootDir, calleeSym.filePath),
            calleeSym.line,
            calleeSym.line + 20,
          )
          if (defContent) {
            snippets.push({
              filePath: calleeSym.filePath,
              startLine: calleeSym.line,
              endLine: calleeSym.line + 20,
              content: defContent,
              relevance: 0.6,  // 高于调用点，优先被选中
              reason: `${sym.name} 调用了 ${c.callee}（被调用方定义，依赖扩展）`,
            })
          }
        }
      }
      // 2. 读取调用点代码（callerFile）— 次优先
      const callKey = `${c.callerFile}:${c.line}`
      if (!seen.has(callKey)) {
        seen.add(callKey)
        const content = readFileSnippet(join(graph.rootDir, c.callerFile), Math.max(1, c.line - 3), c.line + 10)
        if (content) {
          snippets.push({
            filePath: c.callerFile,
            startLine: Math.max(1, c.line - 3),
            endLine: c.line + 10,
            content,
            relevance: 0.45,
            reason: `${sym.name} 调用了 ${c.callee}（调用链扩展）`,
          })
        }
      }
    }
  }

  return snippets
}

/** 依赖扩展：找到关键文件后，扩展其依赖和被依赖 */
function expandByDependencies(graph: CodeGraph, files: string[]): CodeSnippet[] {
  const snippets: CodeSnippet[] = []
  const seen = new Set<string>()

  for (const f of files.slice(0, 5)) {
    // 正向依赖：它引用了谁
    const deps = findDependencies(graph, f)
    for (const d of deps.slice(0, 3)) {
      const key = d.to
      if (seen.has(key)) continue
      seen.add(key)
      // 尝试找到被引用的文件
      const depFile = graph.files.find(gf =>
        gf.path === d.to || gf.path.endsWith(d.to) || d.to.endsWith(gf.path)
      )
      if (depFile) {
        const content = readFileSnippet(join(graph.rootDir, depFile.path), 1, Math.min(depFile.lines, 30))
        if (content) {
          snippets.push({
            filePath: depFile.path,
            startLine: 1,
            endLine: Math.min(depFile.lines, 30),
            content,
            relevance: 0.4,
            reason: `${f} 的依赖（依赖扩展）`,
          })
        }
      }
    }
  }

  return snippets
}

// ─── 工具函数 ──────────────────────────────────────────────

/** 读取文件指定行范围的片段 */
function readFileSnippet(filePath: string, startLine: number, endLine: number): string {
  try {
    const content = readFileSync(filePath, 'utf-8')
    const lines = content.split('\n')
    const start = Math.max(0, startLine - 1)
    const end = Math.min(lines.length, endLine)
    return lines.slice(start, end).join('\n')
  } catch {
    return ''
  }
}

/** 去重：相同文件+行范围的只保留相关度最高的 */
function deduplicate(snippets: CodeSnippet[]): CodeSnippet[] {
  const map = new Map<string, CodeSnippet>()
  for (const s of snippets) {
    const key = `${s.filePath}:${s.startLine}-${s.endLine}`
    const existing = map.get(key)
    if (!existing || s.relevance > existing.relevance) {
      map.set(key, s)
    }
  }
  return Array.from(map.values())
}

// ════════════════════════════════════════════════════════════
// 主检索函数
// ════════════════════════════════════════════════════════════

/**
 * 根据任务描述精准检索代码片段
 *
 * @param graph 代码语义图谱
 * @param task 任务描述
 * @param maxSnippets 最多返回几个片段
 * @param maxTokens 总 token 上限
 */
export function retrieveRelevantCode(
  graph: CodeGraph,
  task: string,
  maxSnippets: number = 8,
  maxTokens: number = 6000,
): RetrievalResult {
  const keywords = extractKeywords(task)
  const paths = extractPaths(task)

  // 多路召回
  const pathSnippets = recallByPath(graph, paths)
  const keywordResult = recallByKeywords(graph, keywords)
  const purposeSnippets = recallByPurpose(graph, task)

  // 扩展召回
  const callChainSnippets = expandByCallChain(graph, keywordResult.symbols)
  const depSnippets = expandByDependencies(graph, pathSnippets.map(s => s.filePath))

  // 合并 + 去重 + 排序
  const allSnippets = deduplicate([
    ...pathSnippets,
    ...keywordResult.snippets,
    ...purposeSnippets,
    ...callChainSnippets,
    ...depSnippets,
  ]).sort((a, b) => b.relevance - a.relevance)

  // 文件多样性优先截断：按文件分组轮询，确保不同文件都有代表
  const byFile = new Map<string, CodeSnippet[]>()
  for (const s of allSnippets) {
    if (!byFile.has(s.filePath)) byFile.set(s.filePath, [])
    byFile.get(s.filePath)!.push(s)
  }
  // 每个文件的 snippets 已按 relevance 降序（因为 allSnippets 已排序）
  const fileOrder = Array.from(byFile.entries())
    .sort((a, b) => b[1][0]!.relevance - a[1][0]!.relevance)
    .map(([f]) => f)

  let totalTokens = 0
  const result: CodeSnippet[] = []
  let fileIdx = 0
  const filePtrs = new Map<string, number>()

  while (result.length < maxSnippets && fileIdx < fileOrder.length) {
    const file = fileOrder[fileIdx]!
    const fileSnippets = byFile.get(file)!
    const ptr = filePtrs.get(file) ?? 0
    if (ptr < fileSnippets.length) {
      const s = fileSnippets[ptr]!
      const snippetTokens = Math.ceil(s.content.length / 4)
      if (totalTokens + snippetTokens <= maxTokens) {
        result.push(s)
        totalTokens += snippetTokens
      } else {
        // token 超限，跳过这个 snippet 但继续尝试其他文件的更小片段
        filePtrs.set(file, ptr + 1)
      }
      filePtrs.set(file, ptr + 1)
    }
    fileIdx = (fileIdx + 1) % fileOrder.length
    // 如果所有文件都遍历完了，退出
    if (result.length > 0 && fileIdx === 0) {
      const allExhausted = fileOrder.every(f => (filePtrs.get(f) ?? 0) >= (byFile.get(f)?.length ?? 0))
      if (allExhausted) break
    }
  }

  // 相关文件（去重）
  const relatedFiles = Array.from(new Set(result.map(s => s.filePath)))
    .map(p => graph.files.find(f => f.path === p))
    .filter((f): f is FileNode => f !== undefined)

  return {
    snippets: result,
    graphSummary: '', // 由调用方填充
    relatedSymbols: keywordResult.symbols,
    relatedFiles,
  }
}

/**
 * 格式化检索结果为 AI 可读的文本
 */
export function formatRetrievalResult(result: RetrievalResult): string {
  const parts: string[] = []

  parts.push(`# 代码检索结果（${result.snippets.length} 个片段）`)

  if (result.relatedSymbols.length > 0) {
    parts.push('\n## 相关符号')
    for (const s of result.relatedSymbols.slice(0, 10)) {
      parts.push(`- ${s.kind} ${s.name} @ ${s.filePath}:${s.line}${s.exported ? ' (导出)' : ''}`)
    }
  }

  if (result.relatedFiles.length > 0) {
    parts.push('\n## 相关文件')
    for (const f of result.relatedFiles) {
      parts.push(`- ${f.path} (${f.purpose}, ${f.lines}行)`)
    }
  }

  parts.push('\n## 代码片段')
  for (let i = 0; i < result.snippets.length; i++) {
    const s = result.snippets[i]!
    parts.push(`### 片段 ${i + 1}: ${s.filePath}:${s.startLine}-${s.endLine}`)
    parts.push(`相关度: ${(s.relevance * 100).toFixed(0)}% | 原因: ${s.reason}`)
    parts.push('```')
    parts.push(s.content)
    parts.push('```')
  }

  return parts.join('\n')
}
