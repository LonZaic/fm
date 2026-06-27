// ════════════════════════════════════════════════════════════
// matcher.ts — Chunk & Skill 语义匹配引擎
// ════════════════════════════════════════════════════════════
// 职责：根据用户消息，匹配最合适的 chunk（代码模板）和 skill（方法论）
// 策略：关键词命中 + 意图识别 + 技术栈检测，加权打分
// 不调 API，纯启发式，零 token 开销
// ════════════════════════════════════════════════════════════

import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

// ─── 类型 ──────────────────────────────────────────────────

export interface ChunkMeta {
  id: string
  name: string
  category: string
  description: string
  keywords: string[]
  techStack: string[]
  intent: string[]
  variables: { name: string; description: string; required: boolean }[]
  template: string
}

export interface SkillMeta {
  id: string
  name: string
  description: string
  keywords: string[]
  intent: string[]
  prerequisites: string[]
  steps: string[]
  exitConditions: string[]
  antiPatterns: string[]
}

interface Registry {
  version: number
  chunks?: ChunkMeta[]
  skills?: SkillMeta[]
}

export interface MatchResult {
  chunk: ChunkMeta | null
  skill: SkillMeta | null
  chunkScore: number
  skillScore: number
  chunkTemplate: string | null    // 模板正文（已读取）
}

// ─── 注册表加载（懒加载 + 缓存） ──────────────────────────

let _chunksCache: ChunkMeta[] | null = null
let _skillsCache: SkillMeta[] | null = null

function getDirname(): string {
  // 兼容 ESM
  try {
    return dirname(fileURLToPath(import.meta.url))
  } catch {
    // fallback: 相对当前文件
    return __dirname as string
  }
}

function loadChunksRegistry(): ChunkMeta[] {
  if (_chunksCache) return _chunksCache
  const base = getDirname()
  const regPath = join(base, 'chunks', '_registry.json')
  if (!existsSync(regPath)) { _chunksCache = []; return _chunksCache }
  try {
    const raw = readFileSync(regPath, 'utf-8')
    const reg: Registry = JSON.parse(raw)
    _chunksCache = reg.chunks ?? []
  } catch {
    _chunksCache = []
  }
  return _chunksCache
}

function loadSkillsRegistry(): SkillMeta[] {
  if (_skillsCache) return _skillsCache
  const base = getDirname()
  const regPath = join(base, 'skills', '_registry.json')
  if (!existsSync(regPath)) { _skillsCache = []; return _skillsCache }
  try {
    const raw = readFileSync(regPath, 'utf-8')
    const reg: Registry = JSON.parse(raw)
    _skillsCache = reg.skills ?? []
  } catch {
    _skillsCache = []
  }
  return _skillsCache
}

/** 重新加载注册表（用户增删 chunk/skill 后调用） */
export function refreshRegistry(): void {
  _chunksCache = null
  _skillsCache = null
}

// ─── 意图识别 ──────────────────────────────────────────────

export type TaskIntent = 'create' | 'fix' | 'debug' | 'test' | 'refactor' | 'explore' | 'implement' | 'improve' | 'verify' | 'chat' | 'unknown'

export function detectIntent(text: string): TaskIntent {
  const t = (text || '').trim().toLowerCase()
  if (!t) return 'unknown'

  // 闲聊
  if (/^(hi|hey|hello|你好|嗨|哈喽|嘿|谢谢|ok|好的|再见|bye)/i.test(t)) return 'chat'
  if (/^(你能|你会|你可以|你是谁|介绍)/.test(t)) return 'chat'

  // 修复/调试
  if (/(fix|修复|修一下|bug|报错|error|崩溃|不工作|失败|broken|throw|exception)/i.test(t)) return 'fix'
  if (/(debug|调试|排查|定位问题)/i.test(t)) return 'debug'

  // 测试
  if (/(test|测试|tdd|unit test|单元测试|spec|覆盖率)/i.test(t)) return 'test'

  // 重构/优化
  if (/(refactor|重构|优化|清理|重写|整理|improve)/i.test(t)) return 'refactor'

  // 创建/实现
  if (/(create|创建|新建|添加|加一个|写一个|实现|implement|build|搭建|make)/i.test(t)) return 'create'
  if (/(crud|增删改查|接口|api|登录|注册|auth|组件|component)/i.test(t)) return 'implement'

  // 探索
  if (/(分析|analyze|了解|explore|看看|查看|inspect)/i.test(t)) return 'explore'

  return 'unknown'
}

// ─── 技术栈检测 ────────────────────────────────────────────

export function detectTechStack(text: string): string[] {
  const t = (text || '').toLowerCase()
  const stack: string[] = []
  if (/(python|py|fastapi|django|flask)/i.test(t)) stack.push('python')
  if (/(fastapi)/i.test(t)) stack.push('fastapi')
  if (/(django)/i.test(t)) stack.push('django')
  if (/(react|jsx|tsx|hook)/i.test(t)) stack.push('react')
  if (/(vue)/i.test(t)) stack.push('vue')
  if (/(typescript|ts)/i.test(t)) stack.push('typescript')
  if (/(javascript|js|node)/i.test(t)) stack.push('javascript')
  if (/(jwt|token|auth)/i.test(t)) stack.push('jwt')
  return stack
}

// ─── 打分匹配 ──────────────────────────────────────────────

function scoreChunk(chunk: ChunkMeta, text: string, intent: TaskIntent, techStack: string[]): number {
  let score = 0
  const t = text.toLowerCase()

  // 关键词命中（权重最高）
  for (const kw of chunk.keywords) {
    if (t.includes(kw.toLowerCase())) score += 10
  }

  // 意图匹配
  if (chunk.intent.includes(intent)) score += 5

  // 技术栈匹配
  for (const ts of chunk.techStack) {
    if (techStack.includes(ts)) score += 3
  }

  return score
}

function scoreSkill(skill: SkillMeta, text: string, intent: TaskIntent): number {
  let score = 0
  const t = text.toLowerCase()

  // 关键词命中
  for (const kw of skill.keywords) {
    if (t.includes(kw.toLowerCase())) score += 10
  }

  // 意图匹配（权重高）
  if (skill.intent.includes(intent)) score += 8

  return score
}

// ─── 读取模板正文 ──────────────────────────────────────────

function loadChunkTemplate(templatePath: string): string | null {
  const base = getDirname()
  const full = join(base, 'chunks', templatePath)
  if (!existsSync(full)) return null
  try {
    return readFileSync(full, 'utf-8')
  } catch {
    return null
  }
}

// ─── 主匹配函数 ────────────────────────────────────────────

/**
 * 匹配 chunk 和 skill
 * 阈值：chunk >= 10, skill >= 8 才算命中
 * 返回最佳匹配（可能都为 null）
 */
export function matchChunkAndSkill(text: string): MatchResult {
  const intent = detectIntent(text)
  const techStack = detectTechStack(text)

  // 闲聊/未知意图直接返回空
  if (intent === 'chat' || intent === 'unknown') {
    return { chunk: null, skill: null, chunkScore: 0, skillScore: 0, chunkTemplate: null }
  }

  // 匹配 chunk
  const chunks = loadChunksRegistry()
  let bestChunk: ChunkMeta | null = null
  let bestChunkScore = 0
  for (const c of chunks) {
    const s = scoreChunk(c, text, intent, techStack)
    if (s > bestChunkScore) { bestChunkScore = s; bestChunk = c }
  }
  const CHUNK_THRESHOLD = 10
  if (bestChunkScore < CHUNK_THRESHOLD) bestChunk = null

  // 匹配 skill
  const skills = loadSkillsRegistry()
  let bestSkill: SkillMeta | null = null
  let bestSkillScore = 0
  for (const s of skills) {
    const sc = scoreSkill(s, text, intent)
    if (sc > bestSkillScore) { bestSkillScore = sc; bestSkill = s }
  }
  const SKILL_THRESHOLD = 8
  if (bestSkillScore < SKILL_THRESHOLD) bestSkill = null

  // 读取模板正文
  let chunkTemplate: string | null = null
  if (bestChunk) chunkTemplate = loadChunkTemplate(bestChunk.template)

  return {
    chunk: bestChunk,
    skill: bestSkill,
    chunkScore: bestChunkScore,
    skillScore: bestSkillScore,
    chunkTemplate,
  }
}

// ─── 手动查询（给 /chunk /skill 命令用） ──────────────────

export function listChunks(): ChunkMeta[] {
  return loadChunksRegistry()
}

export function listSkills(): SkillMeta[] {
  return loadSkillsRegistry()
}

export function findChunkById(id: string): ChunkMeta | null {
  return loadChunksRegistry().find(c => c.id === id) ?? null
}

export function findSkillById(id: string): SkillMeta | null {
  return loadSkillsRegistry().find(s => s.id === id) ?? null
}

// ─── 构建注入 prompt ───────────────────────────────────────

/**
 * 把匹配结果转成 system prompt 片段
 * AI 看到这段后：chunk 给代码起点，skill 给执行步骤
 */
export function buildMatchPrompt(match: MatchResult): string {
  const parts: string[] = []

  if (match.chunk && match.chunkTemplate) {
    const c = match.chunk
    const vars = c.variables.map(v => `  - {{${v.name}}}: ${v.description}${v.required ? ' (必填)' : ''}`).join('\n')
    parts.push(`## 代码模板: ${c.name}
${c.description}
变量:
${vars}

模板内容（参考骨架，按当前项目定制，不要照抄）:
\`\`\`
${match.chunkTemplate}
\`\`\`

使用说明: 这是骨架模板，根据项目实际技术栈、目录结构、命名风格做定制。变量 {{xxx}} 需替换为实际值。`)
  }

  if (match.skill) {
    const s = match.skill
    const steps = s.steps.map((step, i) => `  ${i + 1}. ${step}`).join('\n')
    const anti = s.antiPatterns.map(a => `  - ${a}`).join('\n')
    parts.push(`## 方法论: ${s.name}
${s.description}
执行步骤:
${steps}
避免的反模式:
${anti}
按这个方法论推进，但根据实际情况灵活调整。`)
  }

  return parts.length > 0 ? parts.join('\n\n') : ''
}

// ─── Chunk 自动积累 ────────────────────────────────────────
// AI 写完文件后调用：判断代码是否通用，是则提取成新 chunk
// 启发式判断：文件含 class/router/component 等结构 → 可能通用

/** 判断代码是否值得存为 chunk */
export function isChunkableCode(filePath: string, content: string): boolean {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? ''
  // 只对常见代码文件判断
  if (!['ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'java'].includes(ext)) return false
  // 太短不存（<20行）
  const lines = content.split('\n').length
  if (lines < 20) return false
  // 太长不存（>300行，可能是业务代码）
  if (lines > 300) return false
  // 检测通用模式：class 定义、router 定义、component 定义
  const patterns = [
    /class\s+\w+/,                    // 类定义
    /router\.(get|post|put|delete)/i, // 路由
    /export\s+(const|function)\s+\w+/i, // 导出组件/函数
    /def\s+\w+\s*\(/,                 // Python 函数
    /@(app|router)\.(get|post)/i,     // 装饰器路由
  ]
  return patterns.some(p => p.test(content))
}

/** 从文件路径生成 chunk id */
function makeChunkId(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'chunk'
  const ts = Date.now().toString(36).slice(-4)
  return `${base.toLowerCase()}-${ts}`
}

/** 把代码存为新 chunk，返回 chunk id */
export function saveChunkFromCode(filePath: string, content: string, description?: string): string | null {
  if (!isChunkableCode(filePath, content)) return null
  const id = makeChunkId(filePath)
  const base = getDirname()
  const chunkDir = join(base, 'chunks', id)
  try {
    mkdirSync(chunkDir, { recursive: true })
    // 存模板正文
    const ext = filePath.split('.').pop() ?? 'txt'
    writeFileSync(join(chunkDir, `template.${ext}`), content, 'utf-8')
    // 更新 registry
    const chunks = loadChunksRegistry()
    const newChunk: ChunkMeta = {
      id,
      name: description || `${id} (自动积累)`,
      category: 'auto',
      description: description || `从 ${filePath} 自动提取`,
      keywords: extractKeywords(content),
      techStack: detectTechStack(content),
      intent: ['create', 'implement'],
      variables: [],
      template: `${id}/template.${ext}`,
    }
    chunks.push(newChunk)
    writeFileSync(join(base, 'chunks', '_registry.json'), JSON.stringify({ version: 1, chunks }, null, 2), 'utf-8')
    // 清缓存让下次读取能看到新 chunk
    _chunksCache = null
    return id
  } catch {
    return null
  }
}

/** 从代码中提取关键词（简单：取高频标识符） */
function extractKeywords(content: string): string[] {
  const words = content.match(/[a-zA-Z_][a-zA-Z0-9_]{2,}/g) ?? []
  const freq = new Map<string, number>()
  for (const w of words) {
    freq.set(w, (freq.get(w) ?? 0) + 1)
  }
  // 取出现 >=2 次的前 5 个词作为关键词
  return [...freq.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w.toLowerCase())
}

/** 删除 chunk */
export function deleteChunk(id: string): boolean {
  const chunks = loadChunksRegistry()
  const idx = chunks.findIndex(c => c.id === id)
  if (idx < 0) return false
  chunks.splice(idx, 1)
  const base = getDirname()
  try {
    writeFileSync(join(base, 'chunks', '_registry.json'), JSON.stringify({ version: 1, chunks }, null, 2), 'utf-8')
    _chunksCache = null
    return true
  } catch {
    return false
  }
}
