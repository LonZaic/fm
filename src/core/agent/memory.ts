// ============================================================
// 记忆子 Agent — RAG 语义检索 + AI 智能提取
// ============================================================
// ForgeMeteor 的记忆系统有两个引擎:
//
// 引擎1: RAG (Retrieval-Augmented Generation) — 语义记忆
//   把对话内容向量化 → 存 SQLite → 新消息来时语义搜索 → 注入 system prompt
//
// 引擎2: AI 记忆子 Agent — 智能提取
//   每轮对话后派一个专门的子 Agent，用 AI 理解对话内容，
//   智能提取: 项目目标 / 用户警告 / 技术栈 / 代码规范 / 偏好 / 错误教训
//   优势: 不像正则那样闹笑话（"别担心"不会被当成警告）
// ============================================================
import type { MemoryDocument, MemoryChunk, MemorySearchResult } from '../types.js'
import { createEmptyMemoryDoc } from '../types.js'
import { readFile, writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { dirname } from 'path'
import {
  generateEmbedding, storeMemoryChunk, searchSimilar,
  getAllChunks, rebuildVocab, pruneOldChunks, deleteMemoryChunksByContent,
  setEmbedDbPath,
} from './embedding.js'
import { projectMemoryFile, projectMemoryDir } from '../../services/project-paths.js'

// ─── 磁盘读写 ──────────────────────────────────────────────
// 记忆按项目分：projectPath 决定文件路径
// projectPath = null → 不持久化（对话级记忆，只在 state 里接力共享）

/**
 * 从磁盘加载项目记忆
 * @param projectPath 项目绝对路径。null → 返回空文档（对话级记忆）
 */
export async function loadMemoryDoc(projectPath: string | null): Promise<MemoryDocument> {
  if (!projectPath) return createEmptyMemoryDoc()
  const file = projectMemoryFile(projectPath)
  try {
    if (existsSync(file)) {
      const raw = await readFile(file, 'utf-8')
      return JSON.parse(raw) as MemoryDocument
    }
  } catch { /* JSON 损坏或文件不存在 → 返回空文档 */ }
  return createEmptyMemoryDoc()
}

/**
 * 保存记忆到磁盘（仅当有 projectPath 才持久化）
 * @param projectPath 项目绝对路径。null → 不写盘（对话级记忆）
 */
export async function saveMemoryDoc(doc: MemoryDocument, projectPath: string | null): Promise<void> {
  if (!projectPath) return  // 对话级记忆：不持久化
  doc.updatedAt = Date.now()
  const file = projectMemoryFile(projectPath)
  const dir = dirname(file)
  if (!existsSync(dir)) await mkdir(dir, { recursive: true })
  await writeFile(file, JSON.stringify(doc, null, 2), 'utf-8')
}

/**
 * 切换 embedding 数据库到指定项目
 * 必须在 loadMemoryDoc 之后、retrieveRelevantMemories 之前调用
 */
export async function switchProjectContext(projectPath: string | null): Promise<void> {
  if (projectPath) {
    const dir = projectMemoryDir(projectPath)
    if (!existsSync(dir)) await mkdir(dir, { recursive: true })
    setEmbedDbPath(projectPath, dir)
  }
  // projectPath = null → 用内存临时库（不持久化），setEmbedDbPath 已默认处理
}

// ─── 语义检索 ──────────────────────────────────────────────

/**
 * RAG 语义检索: 给定用户消息，返回最相关的记忆片段
 *
 * 策略:
 *   1. 先用完整用户消息做语义搜索 → 获取 topK 结果
 *   2. 如果结果 < 2条 → 提取关键词补充搜索
 *   3. 去重后返回
 *
 * @param userMessage 用户刚发的消息
 * @param topK        返回前几条
 * @returns 按相关度排序的记忆片段
 */
export async function retrieveRelevantMemories(
  userMessage: string,
  topK: number = 5,
): Promise<MemorySearchResult[]> {
  // 1. 语义搜索
  const results = searchSimilar(userMessage, topK)

  // 2. 结果太少 → 用关键词补充
  if (results.length < 2) {
    const keywords = extractKeywords(userMessage)
    for (const kw of keywords) {
      const kwResults = searchSimilar(kw, 2)
      for (const r of kwResults) {
        // 去重
        if (!results.find(e => e.chunk.id === r.chunk.id)) {
          results.push(r)
        }
      }
    }
  }

  return results
}

/**
 * 从文本中提取关键词
 *
 * 中文: 取所有2-3字片段（滑动窗口）
 * 英文: 取 >3字符的单词
 * 返回去重后的前10个
 */
function extractKeywords(text: string): string[] {
  const kws: string[] = []

  // 中文关键词: 2-3字滑动窗口
  const cjk = text.replace(/[^一-鿿]/g, '')  // 只保留中文字符
  for (let len = 3; len >= 2; len--) {
    for (let i = 0; i <= cjk.length - len; i++) {
      kws.push(cjk.slice(i, i + len))
    }
  }

  // 英文关键词: >3字符的单词
  const enWords = text.toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 3)
  kws.push(...enWords)

  return [...new Set(kws)].slice(0, 10)
}

/**
 * 将记忆注入系统提示词
 * 只注入相关度 > 0.15 的片段
 */
export function injectMemoriesIntoPrompt(
  systemPrompt: string,
  memories: MemorySearchResult[],
): string {
  if (memories.length === 0) return systemPrompt

  const lines = memories
    .filter(m => m.score > 0.15)  // 相关度门槛
    .map(m => `- ${m.chunk.content} (相关度: ${Math.round(m.score * 100)}%)`)

  if (lines.length === 0) return systemPrompt

  return systemPrompt + '\n\n## 相关记忆\n以下是从过往对话中检索到的相关信息：\n' + lines.join('\n')
}

// ════════════════════════════════════════════════
// AI 记忆子 Agent — 每轮对话智能提取
// ════════════════════════════════════════════════
// 每轮对话结束后，派一个专门的 AI 子 Agent 去:
//   1. 读当前 MemoryDocument（之前积累的记忆）
//   2. 读本轮对话片段
//   3. 判断: 有什么新信息？有什么旧信息已经过时？
//   4. 返回结构化 JSON → 合并到 MemoryDocument → 实时存盘
//
// 为什么每轮而不是最后一次性？
//   - Relay 随时可能触发，记忆必须是最新的
//   - 每轮提取成本低（~500 tokens），对话本来就要花几十万 tokens
//   - 每轮只分析本轮，Agent 不会漏掉中间轮次的关键转折
// ════════════════════════════════════════════════

/**
 * 记忆子 Agent 的主入口
 *
 * @param roundContent  本轮对话内容（截断后的 user/assistant/tool 消息）
 * @param currentDoc    当前的 MemoryDocument
 * @param api           LLM 客户端
 * @returns             更新后的 MemoryDocument
 */
export async function memoryAgentExtract(
  roundContent: string,
  currentDoc: MemoryDocument,
  api?: { chat: (p: any) => Promise<{ text: string }> },
  signal?: AbortSignal,
): Promise<MemoryDocument> {
  const doc = { ...currentDoc }  // 浅拷贝

  // ════════════════════════════════════════════════
  // 引擎1: RAG — 语义分块存储（传统代码，纯数学）
  // ════════════════════════════════════════════════
  if (roundContent.trim()) {
    await storeMemoryChunk({
      id: `round-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      content: roundContent.slice(0, 500),
      embedding: await generateEmbedding(roundContent.slice(0, 500), api),
      source: 'conversation',
      createdAt: Date.now(),
    })
  }

  // ════════════════════════════════════════════════
  // 引擎2: AI 记忆子 Agent — 智能提取
  // ════════════════════════════════════════════════
  if (api) {
    try {
      const extracted = await runMemorySubAgent(api, roundContent, currentDoc, signal)

      // ── 合并提取结果 ──
      // 注意: 字段如果返回了值就替换（包括空数组=清空），不返回 = 保持不变

      if (extracted.projectGoal !== undefined) {
        const val = (extracted.projectGoal || '').trim()
        if (val) {
          doc.projectGoal = val
          await storeMemoryChunk({
            id: `goal-${Date.now()}`,
            content: `项目目标: ${val}`,
            embedding: await generateEmbedding(`项目目标: ${val}`, api),
            source: 'goal',
            createdAt: Date.now(),
          })
        }
      }

      if (extracted.userWarnings !== undefined) {
        doc.userWarnings = extracted.userWarnings || []
        for (const w of doc.userWarnings) {
          await storeMemoryChunk({
            id: `warn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content: `用户警告: ${w}`,
            embedding: await generateEmbedding(`用户警告: ${w}`, api),
            source: 'warning',
            createdAt: Date.now(),
          })
        }
      }

      if (extracted.techStack !== undefined) {
        const val = (extracted.techStack || '').trim()
        doc.techStack = val
        if (val) {
          await storeMemoryChunk({
            id: `tech-${Date.now()}`,
            content: `技术栈: ${val}`,
            embedding: await generateEmbedding(`技术栈: ${val}`, api),
            source: 'convention',
            createdAt: Date.now(),
          })
        }
      }

      if (extracted.conventions !== undefined) {
        doc.conventions = extracted.conventions || []
        for (const c of doc.conventions) {
          await storeMemoryChunk({
            id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content: `规范: ${c}`,
            embedding: await generateEmbedding(`规范: ${c}`, api),
            source: 'convention',
            createdAt: Date.now(),
          })
        }
      }

      if (extracted.preferences !== undefined) {
        doc.preferences = extracted.preferences || ''
        if (doc.preferences) {
          await storeMemoryChunk({
            id: `pref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content: `用户偏好: ${doc.preferences}`,
            embedding: await generateEmbedding(`用户偏好: ${doc.preferences}`, api),
            source: 'preference',
            createdAt: Date.now(),
          })
        }
      }

      if (extracted.pastMistakes !== undefined) {
        doc.pastMistakes = extracted.pastMistakes || []
        for (const m of doc.pastMistakes) {
          await storeMemoryChunk({
            id: `mistake-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content: `避免再犯: ${m}`,
            embedding: await generateEmbedding(`避免再犯: ${m}`, api),
            source: 'convention',
            createdAt: Date.now(),
          })
        }
      }

      if (extracted.importantContext && typeof extracted.importantContext === 'string' && extracted.importantContext.trim()) {
        doc.importantContext = extracted.importantContext.trim()
      }

      // ── 语义作废: 删除 RAG 向量库里的过时记忆 ──
      // 子 Agent 返回 invalidateMemories（内容片段列表），
      // 主流程按内容 LIKE 匹配删除旧 chunk，保持向量库与文档同步。
      if (extracted.invalidateMemories && extracted.invalidateMemories.length > 0) {
        deleteMemoryChunksByContent(extracted.invalidateMemories)
      }

    } catch {
      // 子 Agent 失败 → 不影响主流程
    }
  }

  doc.updatedAt = Date.now()
  pruneOldChunks(1000)

  return doc
}

/**
 * 🔥 记忆子 Agent — 调用 AI 分析本轮对话
 *
 * System Prompt 核心:
 *   - 每轮被调用，只分析这一轮
 *   - 看当前记忆 → 看本轮对话 → 有变化就返回
 *   - 可以新增、修改、删除（返回完整字段值）
 *   - 不返回的字段 = 保持不变
 */
async function runMemorySubAgent(
  api: { chat: (p: any) => Promise<{ text: string }> },
  roundContent: string,
  currentDoc: MemoryDocument,
  signal?: AbortSignal,
): Promise<{
  projectGoal?: string | null
  userWarnings?: string[] | null
  techStack?: string | null
  conventions?: string[] | null
  preferences?: string | null
  pastMistakes?: string[] | null
  importantContext?: string | null
  invalidateMemories?: string[] | null
}> {
  const systemPrompt = `你是 ForgeMeteor 的记忆管理子 Agent。你的唯一工作是维护一个"项目长期记忆文档"(MemoryDocument)。

## 工作方式

每轮对话结束后你被调用一次。你会收到:
1. 当前记忆文档
2. 本轮对话片段

你的任务: 判断本轮对话是否需要更新记忆，用 JSON 返回变更。

## 记忆文档字段

- projectGoal:   项目目标（一句话。有变化就返回新值）
- userWarnings:  用户警告（完整列表。可以新增、也可以移除不再适用的。区分真正的禁令和随口一说——"别担心"不是警告）
- techStack:     技术栈（如 "FastAPI + SQLite + Vue3"。有变化返回新值）
- conventions:   代码规范（完整列表。可增可删）
- preferences:   用户偏好（喜欢怎么工作？）
- pastMistakes:  AI犯过的错（完整列表。可增可删。记录具体错误）
- importantContext: 本轮关键上下文（2-3句话，新对话时加载）
- invalidateMemories: 要作废的旧记忆内容片段（字符串数组）。当用户改口或纠正时，把被取代的旧值放这里，系统会从语义检索库里删除匹配的旧记忆，避免污染后续检索。

## 核心规则

1. 只返回有变化的字段。没变化的字段不要出现在 JSON 里（undefined ≠ null）。
2. 要清空某个字段 → 返回空字符串 "" 或空数组 []。
3. 要删除某条 → 返回不包含它的完整列表。
4. 不确定的不要加。宁缺毋滥。
5. 只输出 JSON，不要其他内容。
6. **改口必填 invalidateMemories**: 凡是覆盖了旧值（techStack 变了、projectGoal 变了、某条 convention 被替换了），都要把被取代的旧内容片段放进 invalidateMemories，否则旧记忆会残留在检索库里污染后续对话。

## 示例

用户改口说用Vue替代React:
{
  "techStack": "Vue3 + FastAPI",
  "conventions": ["用Vue3 Composition API", "用TypeScript"],
  "invalidateMemories": ["技术栈: React", "React"]
}

用户说不要改已有代码（新增警告）:
{
  "userWarnings": ["不要改已有代码"]
}

用户说自己喜欢简洁回复:
{
  "preferences": "回复简洁直接，不要啰嗦"
}

## 记忆更新判断标准
- **技术栈变了** → 更新 techStack（如从 React 换 Vue、加了新的数据库）
- **用户纠正了你** → 加入 pastMistakes（记录具体错误和正确做法）
- **用户说了"不要XXX"** → 加入 userWarnings（但要区分真正的禁令和随口一说）
- **用户说了偏好** → 更新 preferences（"喜欢详细注释"、"不喜欢过度设计"等）
- **发现了项目约定** → 加入 conventions（命名规则、文件组织方式等）
- **不更新的情况**：用户只是闲聊、问个简单问题、没有新信息`

  const userPrompt = `## 当前记忆

${JSON.stringify({
    projectGoal: currentDoc.projectGoal || '(空)',
    userWarnings: currentDoc.userWarnings.length ? currentDoc.userWarnings : '(空)',
    techStack: currentDoc.techStack || '(空)',
    conventions: currentDoc.conventions.length ? currentDoc.conventions : '(空)',
    preferences: currentDoc.preferences || '(空)',
    pastMistakes: currentDoc.pastMistakes.length ? currentDoc.pastMistakes : '(空)',
  }, null, 2)}

## 本轮对话

${roundContent.slice(0, 2000)}

分析本轮对话，返回需要更新的字段。只输出 JSON。`

  const resp = await api.chat({
    model: '',
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    max_tokens: 800,
    signal,
  })

  const text = resp.text || ''
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) return {}

  try {
    const parsed = JSON.parse(jsonMatch[0])
    const result: any = {}
    if ('projectGoal' in parsed) result.projectGoal = typeof parsed.projectGoal === 'string' ? parsed.projectGoal : null
    if ('userWarnings' in parsed) result.userWarnings = Array.isArray(parsed.userWarnings) ? parsed.userWarnings.filter((w: any) => typeof w === 'string') : []
    if ('techStack' in parsed) result.techStack = typeof parsed.techStack === 'string' ? parsed.techStack : null
    if ('conventions' in parsed) result.conventions = Array.isArray(parsed.conventions) ? parsed.conventions.filter((c: any) => typeof c === 'string') : []
    if ('preferences' in parsed) result.preferences = typeof parsed.preferences === 'string' ? parsed.preferences : null
    if ('pastMistakes' in parsed) result.pastMistakes = Array.isArray(parsed.pastMistakes) ? parsed.pastMistakes.filter((m: any) => typeof m === 'string') : []
    if ('importantContext' in parsed) result.importantContext = typeof parsed.importantContext === 'string' ? parsed.importantContext : null
    if ('invalidateMemories' in parsed) result.invalidateMemories = Array.isArray(parsed.invalidateMemories) ? parsed.invalidateMemories.filter((s: any) => typeof s === 'string' && s.trim()) : []
    return result
  } catch {
    return {}
  }
}

// ════════════════════════════════════════════════
// RAG 存储: 把对话内容分块向量化存储
// ════════════════════════════════════════════════

/**
 * 将本轮对话分块存入 RAG
 *
 * 分块策略:
 *   - 用户消息: 一整块（最多300字符）
 *   - AI 回复: 按句子分块（。！？.!?\n 为分隔）
 *   - 太短的句子跳过（<20字符）
 *   - 太长的句子跳过（>500字符）
 *   - 如果 AI 回复太短 + 没有分块 → 整段存
 */
async function storeConversationChunks(
  userMessage: string,
  aiResponse: string,
  api?: { chat: (p: any) => Promise<{ text: string }> },
): Promise<void> {
  // 要存储的块列表（先收集再并行写入）
  const chunks: { id: string; content: string; embedding: Promise<number[]> }[] = []

  // 用户消息: 一整块
  chunks.push({
    id: `msg-${Date.now()}-u`,
    content: `用户说: ${userMessage.slice(0, 300)}`,
    embedding: generateEmbedding(userMessage.slice(0, 300), api),
  })

  // AI 回复: 按句子分块
  const sentences = aiResponse.split(/(?<=[。！？.!?\n])/g)  // 在标点后分割
  for (const sent of sentences) {
    const trimmed = sent.trim()
    // 过滤太短或太长的句子
    if (trimmed.length > 20 && trimmed.length < 500) {
      chunks.push({
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        content: trimmed,
        embedding: generateEmbedding(trimmed, api),
      })
    }
  }

  // AI 回复太短且没有分块 → 整段存
  if (aiResponse.length < 500 && chunks.length <= 1) {
    chunks.push({
      id: `msg-${Date.now()}-a`,
      content: `AI 回复: ${aiResponse.slice(0, 300)}`,
      embedding: generateEmbedding(aiResponse.slice(0, 300), api),
    })
  }

  // 并行写入（await 每个嵌入向量生成完后写入 SQLite）
  for (const c of chunks) {
    storeMemoryChunk({
      id: c.id,
      content: c.content,
      embedding: await c.embedding,
      source: 'conversation',
      createdAt: Date.now(),
    })
  }
}

// ─── 用户手动修改记忆 ──────────────────────────────────────

/**
 * 用户显式修改记忆文档中的某个字段
 * 支持: 追加（数组字段）、覆盖（字符串字段）、清空（value=null）
 */
export function memoryAgentUpdateField(
  field: keyof MemoryDocument,
  value: unknown,
  doc: MemoryDocument,
): MemoryDocument {
  const newDoc = { ...doc }
  if (value === null) {
    // null → 清空
    if (Array.isArray(newDoc[field])) {
      ;(newDoc[field] as unknown[]) = []
    } else {
      ;(newDoc[field] as string) = ''
    }
  } else if (Array.isArray(newDoc[field])) {
    // 数组 → 追加
    ;(newDoc[field] as unknown[]) = [...(newDoc[field] as unknown[]), value]
  } else {
    // 字符串 → 覆盖
    ;(newDoc[field] as string) = String(value)
  }
  newDoc.updatedAt = Date.now()
  return newDoc
}
