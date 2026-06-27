// ============================================================
// Agent 编排器 — 并行子 Agent 的管理中心
// ============================================================
// 这个模块负责管理"多个 AI 同时工作"的场景。
//
// 两种使用场景:
//   A. parallelAgents() — 多角度并行分析（如: 安全审查 + 性能审查 + 正确性审查）
//      每个 Agent 从不同角度审查同一份代码，最后综合结果
//   B. spawnSubAgent() — 独立只读子 Agent（被 spawn_agent 工具调用）
//      主 Agent 派子 Agent 去并行读取不同文件，提高效率
//
// 为什么需要子 Agent？
//   主 Agent 一次只能串行读文件。如果有 5 个文件要读，
//   派 5 个子 Agent 并行读 = 5倍速度。
//   这是 Claude Code Agent Tool 的核心思路。
// ============================================================
import type { AgentResult, ToolDef } from '../types.js'
import {
  createBlackboard, formatBlackboardForAgent, formatBlackboardSummary,
  type Blackboard,
} from './blackboard.js'

// ─── 类型 ──────────────────────────────────────────────────

/** 编排配置 */
export interface OrchestratorConfig {
  maxTokens?: number       // 每个子 Agent 的最大输出 token
  model?: string           // 模型名称
  temperature?: number     // 创意度 (0-1)
}

/** 子 Agent 定义 */
export interface AgentSpec {
  id: string               // Agent ID
  name: string             // Agent 名称（显示用）
  systemPrompt: string     // 系统提示词
}

/** LLM 调用函数签名 */
type ChatFn = (params: {
  model: string
  system: string
  messages: { role: string; content: string }[]
  max_tokens: number
  temperature?: number
}) => Promise<{ text: string }>

// ════════════════════════════════════════════════
// A. 并行多 Agent 审查
// ════════════════════════════════════════════════

/**
 * 并行执行多个 Agent
 *
 * 所有 Agent 同时启动，各自独立工作。
 * 完成后再由"合成 Agent"综合所有结果。
 *
 * 使用场景: 代码审查（安全+性能+正确性三个 Agent 同时审）
 *
 * @param chatFn  LLM 调用函数
 * @param agents  子 Agent 列表
 * @param query   用户问题
 * @param config  配置
 * @returns { results: 各Agent结果[], synthesis: 合成结果 }
 */
export async function parallelAgents(
  chatFn: ChatFn,
  agents: AgentSpec[],
  query: string,
  config: Partial<OrchestratorConfig> = {},
  blackboard?: Blackboard,
): Promise<{ results: AgentResult[]; synthesis: string }> {
  // ── 并行启动所有 Agent（每个 Agent 的 query 注入黑板已知发现）──
  const agentPromises = agents.map(a => {
    // 注入其他 Agent 的已有发现（避免重复，可基于此继续）
    const bbContext = blackboard ? formatBlackboardForAgent(blackboard, a.id) : ''
    const fullQuery = bbContext ? `${bbContext}\n\n## 你的任务\n${query}` : query

    return chatFn({
      model: config.model || 'deepseek-chat',
      system: a.systemPrompt,
      messages: [{ role: 'user', content: fullQuery }],
      max_tokens: config.maxTokens || 2048,
      temperature: config.temperature ?? 0.3,
    }).then(resp => ({
      agentId: a.id,
      text: resp.text,
      reasoning: '',
      toolCalls: [],
      toolResults: [],
      trace: null as unknown as AgentResult['trace'],
    }))
  })

  const results = await Promise.all(agentPromises)

  // ── 合成 Agent: 综合所有结果 + 黑板汇总 ──
  const allResults = results
    .map(r => `## ${r.agentId}\n${r.text}`)
    .join('\n\n---\n\n')

  const bbSummary = blackboard ? formatBlackboardSummary(blackboard) : ''
  const synthInput = bbSummary
    ? `${allResults}\n\n---\n\n${bbSummary}`
    : allResults

  const synthResp = await chatFn({
    model: config.model || 'deepseek-chat',
    system: '你是综合分析师。综合以下多个Agent的结果，给出统一结论。注意去重和冲突处理。',
    messages: [{
      role: 'user',
      content: `综合以下分析结果，给出最终结论:\n\n${synthInput}`,
    }],
    max_tokens: config.maxTokens || 4096,
  })

  return { results, synthesis: synthResp.text }
}

/**
 * 快速并行搜索 — 3个搜索 Agent 同时搜不同方向
 *
 * 方向:
 *   - 通用搜索: 返回关键信息
 *   - 技术搜索: 关注实现细节和最佳实践
 *   - 替代方案: 提出不同思路
 */
export async function parallelSearch(
  chatFn: ChatFn,
  query: string,
  config: Partial<OrchestratorConfig> = {},
): Promise<AgentResult[]> {
  const searchAngles = [
    {
      id: 'general',
      name: '通用搜索',
      prompt: `从通用角度搜索以下问题，返回关键信息和最佳答案。用中文回复，标注来源。问题: ${query}`,
    },
    {
      id: 'technical',
      name: '技术搜索',
      prompt: `从技术角度深入分析以下问题：关注实现细节、代码示例、性能考量、已知陷阱。问题: ${query}`,
    },
    {
      id: 'alternative',
      name: '替代方案',
      prompt: `针对以下问题，提出 2-3 个替代方案或不同思路。每个方案说明适用场景和利弊。问题: ${query}`,
    },
  ]

  return parallelAgents(
    chatFn,
    searchAngles.map(a => ({
      id: a.id,
      name: a.name,
      systemPrompt: a.prompt,
    })),
    query,
    { ...config, maxTokens: 2048 },
  ).then(r => r.results)
}

// ════════════════════════════════════════════════
// B. 独立只读子 Agent（被 spawn_agent 工具调用）
// ════════════════════════════════════════════════

export interface SpawnOptions {
  task: string           // 子 Agent 要完成的任务
  apiKey: string         // API Key
  model: string          // 模型名称
  maxTokens: number      // 最大输出 token
  onProgress?: (event: any) => void  // 进度回调（→ SSE → 前端）
  readOnlyTools?: ToolDef[] // 子 Agent 可调用的只读工具（复用主 Agent 工具实现）
  blackboard?: Blackboard  // 共享黑板（可选，用于多子 Agent 间信息共享）
  agentId?: string       // 子 Agent ID（黑板写入用，默认自动生成）
}

/**
 * 启动一个只读子 Agent
 *
 * 子 Agent 的限制:
 *   - 只能调用传入的 readOnlyTools（只读工具）
 *   - 不能写文件、不能执行命令
 *   - 最多 3 轮工具调用
 *
 * 工作流程:
 *   1. 收到 task → 调用 LLM
 *   2. LLM 回复可能包含工具调用
 *   3. 并行执行工具 → 把结果加入对话 → 再调 LLM
 *   4. 重复最多 3 轮 → 返回最终文本
 *
 * @returns { text: 子Agent的最终回复, toolCalls: 过程中调用的工具 }
 */
export async function spawnSubAgent(
  opts: SpawnOptions,
): Promise<{ text: string; toolCalls: any[] }> {
  const { task, apiKey, model, maxTokens, onProgress, readOnlyTools = [], blackboard, agentId } = opts
  const actualModel = model || 'deepseek-chat'
  const baseURL = process.env.FORGEMETEOR_API_BASE || 'https://api.deepseek.com'
  const myAgentId = agentId || `sub-${Date.now().toString(36)}`

  // 通知前端: 子 Agent 启动了
  onProgress?.({ type: 'start', text: task.slice(0, 60) })

  // ── 注入黑板已知发现（如果有）──
  const bbContext = blackboard ? formatBlackboardForAgent(blackboard, myAgentId) : ''
  const fullTask = bbContext ? `${bbContext}\n\n## 你的任务\n${task}` : task

  // ── 子 Agent 的专属工具（由调用方提供，只读）──
  const toolMap = new Map<string, ToolDef>()
  const tools = readOnlyTools.map(t => {
    toolMap.set(t.name, t)
    return {
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }
  })

  const messages: any[] = [{ role: 'user', content: fullTask }]
  let finalText = ''           // 最终文本
  const allToolCalls: any[] = []  // 过程中调用的所有工具

  // ── 最多 3 轮工具调用 ──
  for (let round = 0; round < 3; round++) {
    try {
      // 调用 LLM（第3轮不给工具 → 强制文本回复）
      const resp = await fetch(`${baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: actualModel,
          messages: [
            {
              role: 'system',
              content: `你是 ForgeMeteor 的只读探索子 Agent。你的任务是快速、准确地完成主 Agent 交给你的文件读取和分析任务。

# 核心规则
1. 只读操作：你只能用 read_file 和 glob 工具。不能写文件、不能改文件、不能执行命令。
2. 用中文回复。
3. 禁止 emoji。
4. 读完文件后自己总结关键信息，不要原样返回全部内容——主 Agent 需要的是你的分析，不是文件 dump。
5. 如果 glob 返回空，尝试不同 pattern 或检查路径拼写。
6. read_file 失败时，报告具体路径和错误信息，不要沉默。
7. 完成了就返回最终分析，不要等待更多指令。

# 效率要求
- 需要读多个文件时，在同一轮中尽可能并行调用 read_file
- 读完了立刻返回分析，不要"再想想"
- 只返回和任务相关的信息，不要列举无关内容

# 输出格式
- 用简短的 markdown 报告返回结果
- 引用关键代码位置（文件名:行号）
- 如果有发现问题（bug、不一致、缺失），标注严重程度

## 工作策略（节约主Agent时间）
- 一次性读完所有需要的文件 → 再写分析。不要读一个分析一个
- 如果任务说"读 X 文件"，先读 X，然后想想 X 里 import 了什么关键的、和任务相关的 → 也读了
- 分析的粒度：不要太细（不要逐行解释），不要太粗（不要只说"有登录功能"），要说出关键的函数名、参数、返回类型、调用关系
- 发现文件不存在 → 立刻报告，不要反复尝试
- 发现和任务无关的内容 → 跳过不提，节省上下文`,
            },
            ...messages,
          ],
          max_tokens: maxTokens || 4096,
          tools: round < 2 ? tools : undefined,  // 第3轮不给工具
          temperature: 0.3,
        }),
      })

      if (!resp.ok) throw new Error(`API ${resp.status}`)
      const data = await resp.json()
      const msg = data.choices?.[0]?.message
      if (!msg) break

      finalText = msg.content || ''
      const tcs = msg.tool_calls || []

      // 没有工具调用 → 子 Agent 完成了
      if (tcs.length === 0) break

      // ── 并行执行工具调用 ──
      const parsedCalls: Array<{
        tc: any
        toolName: string
        args: Record<string, unknown>
      }> = tcs.map((tc: any) => ({
        tc,
        toolName: tc.function?.name as string,
        args: (() => {
          try { return JSON.parse(tc.function?.arguments || '{}') } catch { return {} }
        })() as Record<string, unknown>,
      }))

      // 通知前端: 子 Agent 在调工具
      for (const { toolName, args } of parsedCalls) {
        const detail =
          args.path || args.pattern || args.command || JSON.stringify(args).slice(0, 40)
        onProgress?.({ type: 'tool_start', tool: toolName, detail })
      }

      const toolResults = await Promise.all(parsedCalls.map(async ({ tc, toolName, args }) => {
        allToolCalls.push({ name: toolName, args })
        const tool = toolMap.get(toolName)

        let result = ''
        if (tool) {
          try {
            result = await tool.handler(args)
            // 只读工具也返回结构化摘要，避免超长结果污染子 Agent 上下文
            if (result.length > 4000) {
              result = result.slice(0, 4000) + '\n...(已截断，共 ' + result.length + ' 字符)'
            }
          } catch (e: any) {
            result = `错误: ${e.message || String(e)}`
          }
        } else {
          result = `不支持: ${toolName}`
        }

        return { tc, result }
      }))

      // 通知前端: 工具执行完了
      for (const { tc, result } of toolResults) {
        onProgress?.({
          type: 'tool_end',
          tool: tc.function?.name,
          ok: !result.startsWith('错误:') && !result.startsWith('不支持:'),
        })
      }

      // 把结果加入对话 → 下一轮 AI 可以看到
      for (const { tc, result } of toolResults) {
        messages.push({ role: 'assistant', content: finalText, tool_calls: [tc] })
        messages.push({ role: 'tool', tool_call_id: tc.id, content: result })
      }
    } catch (e: any) {
      onProgress?.({ type: 'error', error: e.message })
      break
    }
  }

  // 通知前端: 子 Agent 完成
  onProgress?.({
    type: 'done',
    text: finalText.slice(0, 100),
    hasTools: allToolCalls.length > 0,
  })

  // ═══ 共享黑板: 把子 Agent 的发现写入黑板 ═══
  // 让子 Agent 的最终回复自动提取关键发现写入黑板，
  // 后续并行启动的其他子 Agent 可以读到这些发现。
  if (blackboard && finalText) {
    try {
      // 简单提取: 把最终回复按行拆，每行作为一个 finding
      // （子 Agent 的回复通常是 markdown 列表，每条就是一个发现）
      const lines = finalText.split('\n')
        .map(l => l.trim())
        .filter(l => l.startsWith('- ') || l.startsWith('* ') || /^\d+\./.test(l))
        .map(l => l.replace(/^[-*]\s+|^\d+\.\s+/, '').trim())
        .filter(l => l.length > 5 && l.length < 200)

      for (const line of lines.slice(0, 10)) {  // 最多写 10 条，避免黑板爆炸
        // 用 line 前 40 字作为 key（去重）
        const key = line.slice(0, 40)
        if (!blackboard.has(key)) {
          blackboard.write(myAgentId, key, line, 'finding')
        }
      }

      // 检测警告关键词 → 写入 warning 类别
      const warningKeywords = ['错误', '失败', 'bug', '问题', '警告', '不正确', '缺失', '冲突', 'deprecated']
      for (const line of lines) {
        if (warningKeywords.some(kw => line.toLowerCase().includes(kw))) {
          const key = `warn:${line.slice(0, 40)}`
          if (!blackboard.has(key)) {
            blackboard.write(myAgentId, key, line, 'warning')
          }
        }
      }
    } catch {
      // 黑板写入失败不影响子 Agent 返回
    }
  }

  return { text: finalText, toolCalls: allToolCalls }
}

// ════════════════════════════════════════════════
// C. Map-Reduce 并行 Agent 任务
// ════════════════════════════════════════════════

/** 可并行执行的 Agent 任务 */
export interface AgentTask<T = any> {
  id: string
  task: string
  context?: T
}

/** Agent 任务执行器 — 由调用方提供，负责跑一个子 Agent */
export type AgentTaskRunner<T, R> = (task: AgentTask<T>) => Promise<R>

/**
 * 并行执行多个 Agent 任务，并汇总结果
 *
 * 使用场景:
 *   - 大任务拆成多个独立子任务并行执行
 *   - 每个子任务可以是纯 LLM 分析，也可以是带工具的子 Agent
 *   - 最后通过 reducer 综合所有结果
 *
 * @param tasks   任务列表
 * @param runner  任务执行器
 * @param reducer 结果汇总器
 */
export async function runParallelAgentTasks<T, R>(
  tasks: AgentTask<T>[],
  runner: AgentTaskRunner<T, R>,
): Promise<R[]> {
  const promises = tasks.map(t =>
    runner(t).catch((e: any) => {
      return { __error: true, message: e.message || String(e), id: t.id } as unknown as R
    }),
  )
  return Promise.all(promises)
}

// ════════════════════════════════════════════════
// D. Map-Reduce 编排 — 真正的分治并行
// ════════════════════════════════════════════════

/** Map 阶段的任务定义 */
export interface MapTask {
  id: string
  task: string
  /** 分配给这个子 Agent 的只读工具列表 */
  tools?: ToolDef[]
}

/** Map 阶段的结果 */
export interface MapResult {
  taskId: string
  text: string
  toolCalls: any[]
  error?: string
}

/** Map-Reduce 完整结果 */
export interface MapReduceResult {
  mapResults: MapResult[]
  synthesis: string
  stats: {
    total: number
    success: number
    failed: number
    totalToolCalls: number
    durationMs: number
  }
}

/**
 * Map-Reduce 编排器 — 分治并行 + 智能综合
 *
 * 这是真正的 map-reduce 模式，分三个阶段:
 *
 *   MAP 阶段: 把大任务拆成 N 个独立子任务，每个子 Agent 并行执行
 *             子 Agent 有完整的工具访问能力（读文件/搜索/glob）
 *             并行度由 concurrency 控制
 *
 *   SHUFFLE 阶段: 收集所有子 Agent 结果，去重，按主题分组
 *
 *   REDUCE 阶段: 合成 Agent 综合所有 MAP 结果，输出统一结论
 *
 * 使用场景:
 *   - 大型代码库审查: 每个子 Agent 审查不同模块
 *   - 多维度分析: 安全/性能/可维护性同时审查
 *   - 批量文件理解: 每个子 Agent 读一部分文件然后综合
 *
 * @param chatFn    LLM 调用函数（用于 REDUCE 合成）
 * @param tasks     MAP 阶段的任务列表
 * @param config    配置
 * @param spawnFn   子 Agent 执行器（带工具的真正 Agent，不是纯 LLM）
 */
export async function mapReduce(
  chatFn: ChatFn,
  tasks: MapTask[],
  config: Partial<OrchestratorConfig> & {
    concurrency?: number       // 并行度，默认 4
    reducePrompt?: string      // REDUCE 阶段的自定义提示词
    onProgress?: (phase: string, detail: any) => void  // 进度回调
  } = {},
  spawnFn?: (task: MapTask) => Promise<MapResult>,
): Promise<MapReduceResult> {
  const startTime = Date.now()
  const concurrency = config.concurrency || 4

  // ═══ MAP 阶段: 并行执行所有子任务 ═══
  config.onProgress?.('map_start', { taskCount: tasks.length, concurrency })

  // 如果调用方提供了 spawnFn → 用真正的子 Agent（带工具）
  // 否则 → 退化为纯 LLM 调用
  const runner = spawnFn || (async (t: MapTask): Promise<MapResult> => {
    try {
      const resp = await chatFn({
        model: config.model || 'deepseek-chat',
        system: `你是 Map-Reduce 的 MAP 子 Agent。你的任务是独立完成分配给你的子任务。
只分析你的那部分，不要试图理解全局。用中文返回分析结果。
返回格式: 简洁的 markdown，引用关键代码位置（文件名:行号）。

## MAP 阶段最佳实践
- 只关心分配给你的范围 — 不要尝试分析全局
- 实事求是 — 不确定的地方标注"推测"
- 引用必须精确到文件名:行号 — 方便主 Agent 定位
- 如果有严重问题（安全漏洞、逻辑错误、数据丢失风险）→ 明确标出严重程度
- 如果分配给你的范围没有发现问题 → 诚实说"未发现问题"即可，不要硬找
- 不要重复任务描述 — 直接给分析结果`,
        messages: [{ role: 'user', content: t.task }],
        max_tokens: config.maxTokens || 4096,
        temperature: config.temperature ?? 0.3,
      })
      return { taskId: t.id, text: resp.text, toolCalls: [] }
    } catch (e: any) {
      return { taskId: t.id, text: '', toolCalls: [], error: e.message || String(e) }
    }
  })

  // 分批并行执行（控制并发数）
  const mapResults: MapResult[] = []
  for (let i = 0; i < tasks.length; i += concurrency) {
    const batch = tasks.slice(i, i + concurrency)
    const batchResults = await Promise.all(batch.map(runner))
    mapResults.push(...batchResults)
  }

  const successCount = mapResults.filter(r => !r.error).length
  const failedCount = mapResults.filter(r => r.error).length
  const totalToolCalls = mapResults.reduce((s, r) => s + r.toolCalls.length, 0)

  config.onProgress?.('map_done', {
    success: successCount,
    failed: failedCount,
    totalToolCalls,
  })

  // ═══ SHUFFLE 阶段: 分组 & 去重 ═══
  config.onProgress?.('shuffle_start', { resultCount: mapResults.length })

  // 按是否有错误分组
  const successResults = mapResults.filter(r => !r.error)
  const errorResults = mapResults.filter(r => r.error)

  // 去重: 相似度 > 0.8 的结果只保留最长那个
  const deduped = deduplicateResults(successResults)

  config.onProgress?.('shuffle_done', {
    before: successResults.length,
    after: deduped.length,
    errors: errorResults.length,
  })

  // ═══ REDUCE 阶段: 合成所有结果 ═══
  config.onProgress?.('reduce_start', { inputCount: deduped.length })

  const allMapText = deduped
    .map(r => `## ${r.taskId}\n${r.text.slice(0, 2000)}`)
    .join('\n\n---\n\n')

  // 错误也加入（让合成 Agent 知道哪些失败了）
  const errorText = errorResults.length > 0
    ? '\n\n## 失败的任务\n' + errorResults.map(r => `- ${r.taskId}: ${r.error}`).join('\n')
    : ''

  const reduceSystemPrompt = config.reducePrompt || `你是 Map-Reduce 的 REDUCE 合成 Agent。
综合以下所有 MAP 子 Agent 的分析结果，给出统一、连贯的最终结论。

# 合成规则
1. 找出所有 MAP 结果中的共识点和矛盾点
2. 矛盾的地方标注出来，说明不同 Agent 的分歧
3. 按重要性排序：🔴严重问题 > 🟡中等问题 > 🟢建议
4. 引用具体的文件路径和行号
5. 用中文输出，结构清晰

## REDUCE 阶段最佳实践
- 不要逐个复述每个 MAP 结果 — 做横向对比和综合
- 共识点合并说，矛盾点对比说，各自独有发现单独说
- 失败的任务标注但不略过 — 失败可能意味着该范围未被覆盖
- 最终结论要先给 TL;DR（一句话总结），再展开细节
- 如果所有 MAP 结果都指向同一个结论 — 说明置信度高，明确标注
- 如果 MAP 结果互相矛盾 — 说明置信度低，标注需要人工判断`

  const synthResp = await chatFn({
    model: config.model || 'deepseek-chat',
    system: reduceSystemPrompt,
    messages: [{
      role: 'user',
      content: `以下 ${deduped.length} 个 MAP 子 Agent 的并行分析结果:\n\n${allMapText}${errorText}\n\n请综合给出最终结论。`,
    }],
    max_tokens: config.maxTokens || 8192,
  })

  config.onProgress?.('reduce_done', { synthesisLen: synthResp.text.length })

  return {
    mapResults,
    synthesis: synthResp.text,
    stats: {
      total: tasks.length,
      success: successCount,
      failed: failedCount,
      totalToolCalls,
      durationMs: Date.now() - startTime,
    },
  }
}

/**
 * 结果去重: 相似度 > threshold 的结果只保留最长那个
 *
 * 用 Jaccard 相似度（单词重叠度）快速估算:
 *   J(A,B) = |A ∩ B| / |A ∪ B|
 *
 * 如果两段文本 Jaccard > 0.6 → 认为是重复的
 */
function deduplicateResults(results: MapResult[], threshold: number = 0.6): MapResult[] {
  if (results.length <= 1) return results

  const kept: MapResult[] = []
  const seen = new Set<number>()

  for (let i = 0; i < results.length; i++) {
    if (seen.has(i)) continue
    let best = results[i]
    const wordsA = new Set(best.text.toLowerCase().split(/\s+/).filter(w => w.length > 1))

    for (let j = i + 1; j < results.length; j++) {
      if (seen.has(j)) continue
      const wordsB = new Set(results[j].text.toLowerCase().split(/\s+/).filter(w => w.length > 1))

      // Jaccard 相似度
      const intersection = new Set([...wordsA].filter(w => wordsB.has(w)))
      const union = new Set([...wordsA, ...wordsB])
      const similarity = union.size > 0 ? intersection.size / union.size : 0

      if (similarity > threshold) {
        seen.add(j)
        // 保留更长的结果
        if (results[j].text.length > best.text.length) {
          best = results[j]
        }
      }
    }
    kept.push(best)
    seen.add(i)
  }

  return kept
}

/**
 * 带迭代的 Map-Reduce: 循环直到达到目标数量
 *
 * 适用场景:
 *   - "找到至少 10 个 bug"
 *   - "审查所有 50 个文件"（分批 map-reduce）
 *
 * @param chatFn       LLM 调用函数
 * @param taskGenerator 每轮生成 MAP 任务的函数（接收上一轮结果，返回新任务）
 * @param config       配置
 * @param spawnFn      子 Agent 执行器
 * @param targetCount  目标数量（达到后停止）
 * @param maxRounds    最大轮数（安全上限）
 */
export async function mapReduceUntil(
  chatFn: ChatFn,
  taskGenerator: (previousResults: MapResult[]) => MapTask[] | Promise<MapTask[]>,
  config: Partial<OrchestratorConfig> & {
    concurrency?: number
    reducePrompt?: string
    onProgress?: (phase: string, detail: any) => void
  } = {},
  spawnFn?: (task: MapTask) => Promise<MapResult>,
  targetCount?: number,
  maxRounds: number = 5,
): Promise<MapReduceResult> {
  const allMapResults: MapResult[] = []
  let synthesis = ''

  for (let round = 0; round < maxRounds; round++) {
    // 检查是否已达到目标
    if (targetCount && allMapResults.filter(r => !r.error).length >= targetCount) {
      break
    }

    // 生成新任务（基于上一轮结果）
    const tasks = await taskGenerator(allMapResults)
    if (tasks.length === 0) break  // 没有更多任务 → 结束

    // 执行本轮 map-reduce
    const result = await mapReduce(chatFn, tasks, {
      ...config,
      onProgress: (phase, detail) => {
        config.onProgress?.(`round${round}_${phase}`, detail)
      },
    }, spawnFn)

    allMapResults.push(...result.mapResults)
    synthesis = result.synthesis  // 保留最后一轮的合成

    config.onProgress?.('round_done', {
      round,
      totalResults: allMapResults.length,
      success: allMapResults.filter(r => !r.error).length,
    })
  }

  // 最终的 REDUCE（如果有多轮结果）
  if (allMapResults.length > 0 && !synthesis) {
    const allMapText = allMapResults
      .map(r => `## ${r.taskId}\n${r.text.slice(0, 1500)}`)
      .join('\n\n---\n\n')

    const synthResp = await chatFn({
      model: config.model || 'deepseek-chat',
      system: `你是 Map-Reduce 的最终合成 Agent。综合以下 ${allMapResults.length} 个 MAP 结果，给出最终结论。`,
      messages: [{ role: 'user', content: allMapText.slice(0, 12000) }],
      max_tokens: config.maxTokens || 8192,
    })
    synthesis = synthResp.text
  }

  return {
    mapResults: allMapResults,
    synthesis,
    stats: {
      total: allMapResults.length,
      success: allMapResults.filter(r => !r.error).length,
      failed: allMapResults.filter(r => r.error).length,
      totalToolCalls: allMapResults.reduce((s, r) => s + r.toolCalls.length, 0),
      durationMs: 0,
    },
  }
}

// ════════════════════════════════════════════════
// E. Pipeline 流水线 — 阶段式串行编排（Claude Code 动态工作流核心能力）
// ════════════════════════════════════════════════
// 与 parallel/mapReduce 不同，pipeline 是串行的：
//   stage1 输出 → stage2 输入 → stage3 输入 → ... → 最终结果
//
// 每个阶段有独立的 system prompt 和工具集，互不干扰。
// 适合：分析→修复→验证 的串联流程
//
// 对标 Claude Code 的 pipeline() 函数

/** Pipeline 阶段定义 */
export interface PipelineStage {
  id: string               // 阶段 ID
  name: string             // 阶段名（显示用）
  systemPrompt: string     // 系统提示词
  /** 上一阶段输出如何注入本阶段（默认直接拼到 user message）*/
  injectAs?: 'user' | 'system' | 'append'
}

/** Pipeline 执行结果 */
export interface PipelineResult {
  stages: Array<{
    id: string
    name: string
    text: string
    durationMs: number
  }>
  finalText: string        // 最后一个阶段的输出
  totalDurationMs: number
}

/**
 * 串行流水线编排
 *
 * 每个阶段的输出作为下一个阶段的输入，依次执行。
 * 适合需要"分析→修复→验证"等串联流程的场景。
 *
 * @param chatFn  LLM 调用函数
 * @param stages  阶段定义列表（按执行顺序）
 * @param initialInput  第一阶段的输入
 * @param config  配置
 * @param onProgress  进度回调
 */
export async function pipeline(
  chatFn: ChatFn,
  stages: PipelineStage[],
  initialInput: string,
  config: Partial<OrchestratorConfig> = {},
  onProgress?: (stageId: string, stageName: string, text: string) => void,
): Promise<PipelineResult> {
  const startTime = Date.now()
  const results: PipelineResult['stages'] = []
  let currentInput = initialInput

  for (const stage of stages) {
    const stageStart = Date.now()
    const injectAs = stage.injectAs ?? 'user'

    let system = stage.systemPrompt
    let messages: { role: string; content: string }[] = []

    if (injectAs === 'user') {
      messages = [{ role: 'user', content: currentInput }]
    } else if (injectAs === 'system') {
      system = `${stage.systemPrompt}\n\n## 上一阶段输出\n${currentInput}`
      messages = [{ role: 'user', content: '请基于上一阶段输出继续。' }]
    } else {
      // append: 追加到 system prompt
      system = `${stage.systemPrompt}\n\n${currentInput}`
      messages = [{ role: 'user', content: '请执行本阶段任务。' }]
    }

    const resp = await chatFn({
      model: config.model || 'deepseek-chat',
      system,
      messages,
      max_tokens: config.maxTokens || 2048,
      temperature: config.temperature ?? 0.3,
    })

    const stageText = resp.text || ''
    const stageResult = {
      id: stage.id,
      name: stage.name,
      text: stageText,
      durationMs: Date.now() - stageStart,
    }
    results.push(stageResult)
    onProgress?.(stage.id, stage.name, stageText)
    currentInput = stageText  // 传递给下一阶段
  }

  return {
    stages: results,
    finalText: results.length > 0 ? results[results.length - 1]!.text : '',
    totalDurationMs: Date.now() - startTime,
  }
}
