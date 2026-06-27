// ============================================================
// 情节记忆引擎 — 四层记忆的第二层
//
// 每次任务自动归档 → 相似任务检索 → 成功方案复用 → 失败教训预警
//
// 四层记忆:
//   Layer 1: 工作记忆 (Working)  — 当前任务状态、计划步骤 → Plan + messages[]
//   Layer 2: 情节记忆 (Episodic) — 过去完成的任务、方案、结果 → 本模块 ← NEW
//   Layer 3: 语义记忆 (Semantic) — 项目知识、偏好、规范 → embedding.ts + memory.ts
//   Layer 4: 程序记忆 (Procedural)— 工具使用模式、套路 → 本模块 (简单版)
// ============================================================
import { Database } from '../../db/driver.js'
import { existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { homedir } from 'os'
import type { Episode, EpisodeMatch } from '../types.js'
import { generateEmbedding, searchSimilar } from './embedding.js'
import type { MemorySearchResult } from '../types.js'

// 全局情节记忆库 — 跨项目共享任务历史
const EPISODE_DB = join(homedir(), '.forgemeteor', 'episodes.db')

let epDb: Database | null = null

function getDb(): Database {
  if (epDb) return epDb
  const dir = dirname(EPISODE_DB)
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    epDb = new Database(EPISODE_DB)
  } catch {
    // 沙箱/权限 → 内存临时库
    epDb = new Database(':memory:')
  }
  epDb.run('PRAGMA journal_mode=WAL')
  epDb.run(`
    CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      task_summary TEXT NOT NULL,
      user_request TEXT NOT NULL,
      approach TEXT NOT NULL,
      result TEXT NOT NULL,
      outcome TEXT NOT NULL,
      tools_used TEXT NOT NULL,
      lessons TEXT NOT NULL,
      tags TEXT NOT NULL,
      embedding BLOB,
      created_at INTEGER NOT NULL
    )
  `)
  epDb.run(`CREATE INDEX IF NOT EXISTS idx_ep_outcome ON episodes(outcome)`)
  epDb.run(`CREATE INDEX IF NOT EXISTS idx_ep_tags ON episodes(tags)`)
  return epDb
}

/** JSON 数组 ↔ 逗号分隔字符串 */
function arrToStr(arr: string[]): string { return arr.join('\t') }
function strToArr(s: string): string[] { return s ? s.split('\t') : [] }

// ═══════════════════════════════════════════
// 任务归档
// ═══════════════════════════════════════════

/** 归档一次完整任务 */
export async function archiveEpisode(
  userRequest: string,
  aiResponse: string,
  toolCalls: { name: string; args: Record<string, unknown> }[],
  toolResults: { output: string; isError?: boolean }[],
  planSteps: string[],
  api?: { chat: (p: any) => Promise<{ text: string }> },
): Promise<Episode> {
  const db = getDb()

  // 1. 用 AI 提取任务摘要 + 教训
  const summary = await extractTaskSummary(userRequest, aiResponse, toolCalls, api)

  // 2. 判断成败
  const hasErrors = toolResults.some(r => r.isError)
  const hasResponse = aiResponse.length > 0
  const hasToolCalls = toolCalls.length > 0
  const allToolsOk = hasToolCalls && !hasErrors
  let outcome: Episode['outcome']
  if (hasErrors) {
    outcome = 'partial'
  } else if (hasResponse || allToolsOk) {
    outcome = 'success'
  } else {
    outcome = 'failure'
  }

  // 3. 提取标签
  const tags = extractTags(userRequest, aiResponse, toolCalls)

  // 4. 提取方案步骤
  const approach = planSteps.length > 0
    ? planSteps
    : [`用户请求: ${userRequest.slice(0, 100)}`, ...toolCalls.map(t => `${t.name}: ${JSON.stringify(t.args).slice(0, 80)}`)]

  // 5. 提取教训
  const lessons = extractLessons(toolResults, outcome)

  // 6. 生成嵌入
  const embedText = `任务: ${summary}\n方案: ${approach.join(' → ')}\n结果: ${outcome}\n标签: ${tags.join(', ')}`
  const embedding = await generateEmbedding(embedText, api)

  const episode: Episode = {
    id: `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    taskSummary: summary,
    userRequest: userRequest.slice(0, 500),
    approach,
    result: aiResponse.slice(0, 300),
    outcome,
    toolsUsed: toolCalls.map(t => t.name),
    lessons,
    tags,
    embedding,
    createdAt: Date.now(),
  }

  // 存入数据库
  db.run(
    `INSERT INTO episodes (id, task_summary, user_request, approach, result, outcome, tools_used, lessons, tags, embedding, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      episode.id,
      episode.taskSummary,
      episode.userRequest,
      arrToStr(episode.approach),
      episode.result,
      episode.outcome,
      arrToStr(episode.toolsUsed),
      arrToStr(episode.lessons),
      arrToStr(episode.tags),
      embedding ? Buffer.from(new Float64Array(embedding).buffer) : null,
      episode.createdAt,
    ],
  )

  // 定期清理旧记录
  const count = (db.query(`SELECT COUNT(*) as c FROM episodes`).get() as any)?.c || 0
  if (count > 500) {
    db.run(`DELETE FROM episodes WHERE id IN (SELECT id FROM episodes ORDER BY created_at ASC LIMIT ?)`, [count - 500])
  }

  return episode
}

/** AI 提取任务摘要 */
async function extractTaskSummary(
  userRequest: string,
  aiResponse: string,
  toolCalls: { name: string; args: Record<string, unknown> }[],
  api?: { chat: (p: any) => Promise<{ text: string }> },
): Promise<string> {
  if (!api) {
    // 无 API 时用规则生成摘要
    const toolNames = toolCalls.map(t => t.name).join(', ')
    return `${userRequest.slice(0, 80)} (使用了: ${toolNames || '直接回复'})`
  }

  try {
    const resp = await api.chat({
      model: '',
      system: `用一句中文总结用户的任务。要求:
- 20字以内，动词开头
- 抓住核心动作（"修复登录超时"而不是"用户反映登录有问题"）
- 包含关键词方便以后搜索
- 不要加"用户要求"、"任务:"等前缀`,
      messages: [{
        role: 'user',
        content: `用户请求: ${userRequest.slice(0, 300)}\n工具调用: ${toolCalls.map(t => t.name).join(', ')}\nAI回复摘要: ${aiResponse.slice(0, 200)}`,
      }],
      max_tokens: 100,
    })
    return resp.text.trim().slice(0, 80) || userRequest.slice(0, 80)
  } catch {
    return userRequest.slice(0, 80)
  }
}

/** 提取标签 */
function extractTags(
  userRequest: string,
  _aiResponse: string,
  toolCalls: { name: string; args: Record<string, unknown> }[],
): string[] {
  const tags: Set<string> = new Set()

  // 从工具调用推断
  for (const tc of toolCalls) {
    switch (tc.name) {
      case 'bash': tags.add('命令行'); break
      case 'file_write': tags.add('文件创建'); break
      case 'file_read': tags.add('文件读取'); break
      case 'search': tags.add('代码搜索'); break
      case 'web_search': tags.add('网络搜索'); break
      case 'web': tags.add('网络请求'); break
      case 'ppt_create': tags.add('PPT生成'); break
      case 'word_create': tags.add('文档生成'); break
      case 'video_merge': tags.add('视频处理'); break
      case 'image_process': tags.add('图片处理'); break
    }
  }

  // 从用户请求推断
  const text = userRequest.toLowerCase()
  if (/创建|新建|生成|写/.test(text)) tags.add('创建')
  if (/删除|清理/.test(text)) tags.add('删除')
  if (/安装|下载|配置/.test(text)) tags.add('配置')
  if (/修复|解决|bug|错误/.test(text)) tags.add('修复')
  if (/搜索|查找|找/.test(text)) tags.add('搜索')
  if (/测试|运行/.test(text)) tags.add('测试')
  if (/项目/.test(text)) tags.add('项目管理')
  if (/代码|编程|函数|组件/.test(text)) tags.add('编码')

  return [...tags].slice(0, 8)
}

/** 提取教训 */
function extractLessons(
  toolResults: { output: string; isError?: boolean }[],
  outcome: string,
): string[] {
  const lessons: string[] = []

  for (const tr of toolResults) {
    if (tr.isError) {
      lessons.push(`错误: ${tr.output.slice(0, 150)}`)
    }
  }

  if (outcome === 'failure') {
    lessons.push('任务未能完成，需要重新规划方案')
  } else if (outcome === 'partial') {
    lessons.push('部分任务未完成，存在错误需要处理')
  }

  return lessons
}

// ═══════════════════════════════════════════
// 情节检索
// ═══════════════════════════════════════════

/** 检索相似的历史任务 */
export function findSimilarEpisodes(
  query: string,
  topK: number = 5,
): EpisodeMatch[] {
  const db = getDb()

  // 1. 语义搜索 (从 RAG embedding)
  const results = searchSimilar(query, topK * 2)
  const episodes = getAllEpisodes()

  const matches: EpisodeMatch[] = []

  // 2. 关键词匹配
  for (const ep of episodes) {
    let score = 0
    const reasons: string[] = []

    // 标签匹配
    const queryLower = query.toLowerCase()
    const matchedTags = ep.tags.filter(t => queryLower.includes(t) || t.includes(queryLower))
    if (matchedTags.length > 0) {
      score += 0.3 * matchedTags.length
      reasons.push(`标签匹配: ${matchedTags.join(', ')}`)
    }

    // 工具匹配
    const queryTools = extractToolsFromQuery(query)
    const matchedTools = ep.toolsUsed.filter(t => queryTools.includes(t))
    if (matchedTools.length > 0) {
      score += 0.2 * matchedTools.length
      reasons.push(`工具匹配: ${matchedTools.join(', ')}`)
    }

    // 任务摘要关键词匹配
    const commonWords = getCommonKeywords(queryLower, ep.taskSummary.toLowerCase())
    if (commonWords.length > 2) {
      score += 0.15 * commonWords.length
      reasons.push(`关键词: ${commonWords.slice(0, 3).join(', ')}`)
    }

    // 结果加成: 成功的任务更有参考价值
    if (ep.outcome === 'success') score += 0.1
    if (ep.outcome === 'failure') score -= 0.05 // 失败的任务降低权重但保留

    // 与语义搜索结果交叉验证
    if (results.some(r => r.chunk.content.includes(ep.taskSummary.slice(0, 20)))) {
      score += 0.15
      reasons.push('语义匹配')
    }

    if (score > 0.15) {
      matches.push({
        episode: ep,
        score: Math.min(score, 1),
        matchReason: reasons.join('; '),
      })
    }
  }

  matches.sort((a, b) => b.score - a.score)
  return matches.slice(0, topK)
}

/** 获取所有情节记录 */
export function getAllEpisodes(): Episode[] {
  const db = getDb()
  const rows = db.query(`SELECT * FROM episodes ORDER BY created_at DESC`).all() as any[]
  return rows.map(r => ({
    id: r.id,
    taskSummary: r.task_summary,
    userRequest: r.user_request,
    approach: strToArr(r.approach),
    result: r.result,
    outcome: r.outcome as Episode['outcome'],
    toolsUsed: strToArr(r.tools_used),
    lessons: strToArr(r.lessons),
    tags: strToArr(r.tags),
    embedding: null,
    createdAt: r.created_at,
  }))
}

/** 从查询中提取工具关键词 */
function extractToolsFromQuery(query: string): string[] {
  const tools: string[] = []
  const lower = query.toLowerCase()
  if (/命令|运行|执行|bash|终端|shell/.test(lower)) tools.push('bash')
  if (/写|创建文件|保存|生成文件|写入/.test(lower)) tools.push('file_write')
  if (/读|查看|打开|读取/.test(lower)) tools.push('file_read')
  if (/搜索|搜|查找|找/.test(lower)) tools.push('search', 'web_search')
  return tools
}

/** 获取公共关键词 */
function getCommonKeywords(a: string, b: string): string[] {
  const wordsA = new Set(a.split(/\s+/).filter(w => w.length > 1))
  const wordsB = new Set(b.split(/\s+/).filter(w => w.length > 1))
  return [...wordsA].filter(w => wordsB.has(w))
}

// ═══════════════════════════════════════════
// 成功方案复用
// ═══════════════════════════════════════════

/**
 * 从成功的历史任务中提取可复用的方案
 */
export function getSuccessPatterns(
  query: string,
  topK: number = 3,
): { approach: string[]; tools: string[]; summary: string; confidence: number }[] {
  const matches = findSimilarEpisodes(query, topK)
  const successMatches = matches.filter(m => m.episode.outcome === 'success')

  return successMatches.map(m => ({
    approach: m.episode.approach,
    tools: m.episode.toolsUsed,
    summary: m.episode.taskSummary,
    confidence: m.score,
  }))
}

/**
 * 检查是否有类似的失败教训需要预警
 */
export function getFailureWarnings(
  query: string,
): { warning: string; pastTask: string; lesson: string }[] {
  const matches = findSimilarEpisodes(query, 5)
  const failures = matches.filter(m =>
    m.episode.outcome === 'failure' || m.episode.outcome === 'partial',
  )

  return failures.slice(0, 3).map(m => ({
    warning: `类似任务"${m.episode.taskSummary}"曾经${m.episode.outcome === 'failure' ? '失败' : '部分完成'}`,
    pastTask: m.episode.taskSummary,
    lesson: m.episode.lessons.join('; ') || '没有记录具体教训',
  }))
}

/**
 * 聚合四层记忆，生成完整的记忆上下文
 */
export function aggregateMemoryContext(
  userMessage: string,
  plan: import('../types.js').Plan | null,
  recentMessages: import('../types.js').Message[],
  semanticMemories: MemorySearchResult[],
): import('../types.js').MemoryContext {
  const episodic = findSimilarEpisodes(userMessage, 5)
  const failures = getFailureWarnings(userMessage)
  const patterns = getSuccessPatterns(userMessage, 3)

  return {
    working: {
      plan,
      recentMessages: recentMessages.slice(-10),
    },
    episodic,
    semantic: semanticMemories,
    procedural: patterns.map(p => ({
      pattern: p.summary,
      tools: p.tools,
      successRate: p.confidence,
    })),
  }
}

/** 将记忆上下文注入到 system prompt */
export function injectMemoryContext(
  systemPrompt: string,
  ctx: import('../types.js').MemoryContext,
): string {
  const parts = [systemPrompt]

  // 情节记忆 — 历史相似任务，告诉AI之前怎么做类似的事
  if (ctx.episodic.length > 0) {
    const lines = ctx.episodic.slice(0, 3).map(m =>
      `- [${m.episode.outcome === 'success' ? '✅成功' : '❌失败'}] ${m.episode.taskSummary}
  原因: ${m.matchReason}${m.episode.lessons.length ? ' | 教训: ' + m.episode.lessons.join('; ') : ''}`
    )
    parts.push('\n## 📜 历史相关任务（之前遇到过类似情况）\n' + lines.join('\n'))
  }

  // 失败预警 — 不要重蹈覆辙
  const failures = ctx.episodic.filter(m => m.episode.outcome !== 'success')
  if (failures.length > 0) {
    parts.push('\n## ⚠️ 不要重蹈覆辙\n' + failures.map(m =>
      `- ${m.episode.taskSummary} → 教训: ${m.episode.lessons.join('; ') || '未记录'}`
    ).join('\n'))
  }

  // 程序记忆 — 成功的工具使用模式
  if (ctx.procedural.length > 0) {
    parts.push('\n## 🔧 推荐工具模式（历史成功率高的做法）\n' + ctx.procedural.map(p =>
      `- ${p.pattern}: ${p.tools.join(' → ')} (${Math.round(p.successRate * 100)}% 成功率)`
    ).join('\n'))
  }

  // 语义记忆 — RAG 检索的相关片段
  if (ctx.semantic.length > 0) {
    parts.push('\n## 💾 相关项目记忆\n' + ctx.semantic.map(m =>
      `- ${m.chunk.content}`
    ).join('\n'))
  }

  return parts.join('\n')
}

/** 获取情节统计 */
export function getEpisodeStats(): {
  total: number
  success: number
  failure: number
  partial: number
  topTags: string[]
  recentEpisodes: Episode[]
} {
  const db = getDb()
  const total = (db.query(`SELECT COUNT(*) as c FROM episodes`).get() as any)?.c || 0
  const success = (db.query(`SELECT COUNT(*) as c FROM episodes WHERE outcome='success'`).get() as any)?.c || 0
  const failure = (db.query(`SELECT COUNT(*) as c FROM episodes WHERE outcome='failure'`).get() as any)?.c || 0
  const partial = (db.query(`SELECT COUNT(*) as c FROM episodes WHERE outcome='partial'`).get() as any)?.c || 0

  const recentEpisodes = getAllEpisodes().slice(0, 5)

  // 统计标签频率
  const allTags: Record<string, number> = {}
  for (const ep of recentEpisodes) {
    for (const t of ep.tags) {
      allTags[t] = (allTags[t] || 0) + 1
    }
  }
  const topTags = Object.entries(allTags)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([t]) => t)

  return { total, success, failure, partial, topTags, recentEpisodes }
}
