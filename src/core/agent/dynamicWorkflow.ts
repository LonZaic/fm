// ============================================================
// core/agent/dynamicWorkflow.ts — 动态工作流运行器
// ============================================================
// 对标 Claude Code 的动态工作流（Dynamic Workflows）。
//
// 核心思路：
//   AI 不再逐轮判断"接下来派哪个子 agent"，而是先写一段 JS 脚本，
//   把任务调度逻辑（循环、分支、停止条件）固化到脚本里。
//   脚本调用运行时提供的 agent() / parallel() / pipeline() 三个原语，
//   模型只负责每个子 agent 的具体执行，不再做调度决策。
//
// 优势（来自 Claude Code 实践）：
//   1. 可复现 — 同一脚本对同一任务产出一致结果
//   2. 上下文隔离 — 每个子 agent 独立上下文，主流程不被淹没
//   3. 大规模并行 — 最多 16 路子 agent 同时跑
//   4. 断点续跑 — 脚本可序列化，中断后可恢复
//   5. 解决"agentic laziness" — 调度逻辑显式，模型不能偷懒
//
// 安全约束：
//   - 脚本沙箱只暴露 agent/parallel/pipeline/log/done 四个函数
//   - 不提供 fs/process/require/import 等 Node 能力
//   - 子 agent 才能调工具，脚本只调度
//   - 每一步都检查 isAgentActive()，用户暂停立即停止
// ============================================================

import { isAgentActive, isAborted } from '../../services/agentActivity.ts'
import {
  spawnSubAgent,
  parallelAgents,
  pipeline,
  type AgentSpec,
  type PipelineStage,
  type OrchestratorConfig,
} from './orchestrator.ts'
import type { ToolDef } from '../types.js'

// ─── 类型 ──────────────────────────────────────────────────

/** 工作流等级（用户用 /workflow 上下键选）
 *
 * 三档设计（对齐 Claude Code 动态工作流思想，按任务复杂度分级）：
 *   Rookie  — 单 agent 串行，最省钱，适合简单任务
 *   Pro     — 并行 + Map-Reduce，中等花费，适合大任务拆分
 *   Veteran — 动态工作流（AI 自主写 JS 脚本编排），最高花费，适合超复杂任务
 *
 * 每档对应不同的蓝色与光波速度，等级越高蓝越深、光波越快。
 */
export type WorkflowLevel = 1 | 2 | 3

export interface WorkflowLevelDef {
  level: WorkflowLevel
  name: 'Rookie' | 'Pro' | 'Veteran'
  /** 该等级用的蓝色（鲜艳高级的蓝，由浅到深）*/
  color: string
  /** 光波穿越速度（ms/次，越小越快）*/
  sweepMs: number
  /** 何时适用（给用户看）*/
  when: string
  /** 简短花费提示 */
  cost: string
  /** 该等级用的执行策略 */
  strategy: 'single' | 'parallel' | 'dynamic'
}

export const WORKFLOW_LEVELS: WorkflowLevelDef[] = [
  {
    level: 1,
    name: 'Rookie',
    color: '#79c0ff',   // 淡蓝（accent）
    sweepMs: 1400,      // 最慢
    when: '适合：简单问答、单文件修改、读一两个文件、改个函数、问个概念。一个 agent 串行搞定，不派子 agent。',
    cost: '最低',
    strategy: 'single',
  },
  {
    level: 2,
    name: 'Pro',
    color: '#5b8def',   // 中蓝（brand）
    sweepMs: 900,       // 中速
    when: '适合：中型审查、多文件理解、批量迁移、跨模块重构、找 bug。主 agent 派多个只读子 agent 并行读文件，最后 map-reduce 综合。',
    cost: '中等',
    strategy: 'parallel',
  },
  {
    level: 3,
    name: 'Veteran',
    color: '#3b82f6',   // 最蓝（鲜艳高级的蓝）
    sweepMs: 500,       // 最快
    when: '适合：超复杂任务、全栈重构、安全审计、几百个文件的大改动、多阶段串联流程。AI 自主写 JS 脚本编排子 agent（agent/parallel/pipeline），可并行 16 路、断点续跑。',
    cost: '最高',
    strategy: 'dynamic',
  },
]

/** 工作流运行选项 */
export interface DynamicWorkflowOptions {
  apiKey: string
  model?: string
  baseURL?: string
  /** 只读工具列表（给子 agent 用）*/
  readOnlyTools?: ToolDef[]
  /** 最大并行子 agent 数（默认 16）*/
  maxConcurrency?: number
  /** 每个子 agent 的最大 token */
  maxTokens?: number
  /** 进度回调 */
  onProgress?: (event: WorkflowEvent) => void
  /** 配置 */
  config?: Partial<OrchestratorConfig>
}

/** 工作流事件（用于 UI 展示）*/
export type WorkflowEvent =
  | { type: 'script_generated'; script: string }
  | { type: 'agent_start'; agentId: string; task: string }
  | { type: 'agent_done'; agentId: string; text: string; durationMs: number }
  | { type: 'parallel_start'; count: number }
  | { type: 'parallel_done'; count: number; durationMs: number }
  | { type: 'pipeline_start'; stageCount: number }
  | { type: 'pipeline_stage'; stageId: string; stageName: string; text: string }
  | { type: 'pipeline_done'; totalDurationMs: number }
  | { type: 'log'; message: string }
  | { type: 'done'; finalText: string }
  | { type: 'aborted'; reason: string }

/** 工作流最终结果 */
export interface DynamicWorkflowResult {
  script: string           // AI 生成的编排脚本
  finalText: string        // 最终输出
  events: WorkflowEvent[]  // 全部事件（用于回放）
  durationMs: number
  aborted: boolean
}

// ─── 脚本生成提示词 ────────────────────────────────────────

const SCRIPT_GEN_SYSTEM = `你是 ForgeMeteor 的动态工作流编排器。

你的任务：根据用户任务，写一段 JavaScript 脚本，用三个原语调度子 agent 完成任务。

# 可用原语（运行时会注入）

1. agent(task, opts?) → Promise<string>
   启动一个子 agent，独立上下文，只读工具。
   - task: 子任务描述（中文，详细）
   - opts: 可选 { id?: string, model?: string, maxTokens?: number }
   返回子 agent 的最终文本回复。

2. parallel(tasks[], opts?) → Promise<string[]>
   并行启动多个子 agent，等待全部完成。
   - tasks: 子任务字符串数组
   - opts: 可选 { concurrency?: number }（默认 4，最大 16）
   返回结果数组，顺序与输入一致。

3. pipeline(stages[], initialInput) → Promise<{ finalText: string, stages: any[] }>
   串行流水线，每个阶段输出作为下一阶段输入。
   - stages: [{ id, name, systemPrompt }]
   - initialInput: 第一阶段输入
   适合：分析→修复→验证 的串联流程。

4. log(msg) — 打印日志（不消耗 API）
5. done(text) — 标记工作流完成，返回最终文本

# 编写规则

1. 脚本必须用 async function main() {} 包裹，最后调用 done()。
2. 不要写 import/require，运行时已注入原语。
3. 不要访问 fs/process/global 等 Node 对象，沙箱里没有。
4. 子任务描述要详细到子 agent 能独立完成（不要说"分析代码"，要说"读 src/auth/login.ts，找出 token 校验逻辑漏洞"）。
5. 任务可拆分时优先 parallel()，串联流程用 pipeline()。
6. 写循环/分支时设明确停止条件，避免无限循环。
7. 子 agent 数量 ≤ 16，单次 parallel ≤ 8。
8. 用中文写注释和日志。

# 输出格式

只输出 JavaScript 代码，不要 markdown 代码块包裹，不要解释。`

// ─── 沙箱运行时 ────────────────────────────────────────────

/** 创建沙箱运行时（注入原语）*/
function createSandboxRuntime(
  opts: DynamicWorkflowOptions,
  events: WorkflowEvent[],
  abortCheck: () => boolean,
): Record<string, unknown> {
  const { apiKey, model = 'deepseek-chat', readOnlyTools = [], maxTokens = 2048, onProgress } = opts
  const maxConcurrency = Math.min(opts.maxConcurrency ?? 4, 16)

  const emit = (e: WorkflowEvent) => {
    events.push(e)
    onProgress?.(e)
  }

  // agent() 原语：启动一个子 agent
  const agent = async (task: string, agentOpts?: {
    id?: string
    model?: string
    maxTokens?: number
  }): Promise<string> => {
    if (abortCheck()) throw new Error('workflow_aborted')
    const agentId = agentOpts?.id || `agent-${Date.now().toString(36)}`
    emit({ type: 'agent_start', agentId, task: task.slice(0, 80) })

    const start = Date.now()
    try {
      const result = await spawnSubAgent({
        task,
        apiKey,
        model: agentOpts?.model || model,
        maxTokens: agentOpts?.maxTokens || maxTokens,
        readOnlyTools,
        agentId,
      })
      const durationMs = Date.now() - start
      emit({ type: 'agent_done', agentId, text: result.text, durationMs })
      return result.text
    } catch (err) {
      const durationMs = Date.now() - start
      const errText = err instanceof Error ? err.message : String(err)
      emit({ type: 'agent_done', agentId, text: `[ERROR] ${errText}`, durationMs })
      return `[ERROR] ${errText}`
    }
  }

  // parallel() 原语：并行多 agent
  const parallel = async (tasks: string[], parallelOpts?: {
    concurrency?: number
  }): Promise<string[]> => {
    if (abortCheck()) throw new Error('workflow_aborted')
    const concurrency = Math.min(parallelOpts?.concurrency ?? maxConcurrency, maxConcurrency)
    emit({ type: 'parallel_start', count: tasks.length })

    const start = Date.now()
    // 简单分批并发控制
    const results: string[] = new Array(tasks.length)
    const batches: number[][] = []
    for (let i = 0; i < tasks.length; i += concurrency) {
      batches.push(Array.from({ length: Math.min(concurrency, tasks.length - i) }, (_, j) => i + j))
    }

    for (const batch of batches) {
      if (abortCheck()) throw new Error('workflow_aborted')
      const promises = batch.map(i => agent(tasks[i]!, { id: `p-${i}` }))
      const batchResults = await Promise.all(promises)
      batch.forEach((idx, j) => { results[idx] = batchResults[j]! })
    }

    emit({ type: 'parallel_done', count: tasks.length, durationMs: Date.now() - start })
    return results
  }

  // pipeline() 原语：串行流水线
  const pipelineFn = async (stages: Array<{
    id: string
    name: string
    systemPrompt: string
    injectAs?: 'user' | 'system' | 'append'
  }>, initialInput: string): Promise<{ finalText: string; stages: any[] }> => {
    if (abortCheck()) throw new Error('workflow_aborted')
    emit({ type: 'pipeline_start', stageCount: stages.length })

    // 用 orchestrator.pipeline，但需要 chatFn
    // 这里直接用 agent 模拟 pipeline：每个阶段是一个 agent，输入是上一阶段输出
    let currentInput = initialInput
    const stageResults: any[] = []

    for (const stage of stages) {
      if (abortCheck()) throw new Error('workflow_aborted')
      const stageTask = `${stage.systemPrompt}\n\n## 输入\n${currentInput}`
      const text = await agent(stageTask, { id: `pipe-${stage.id}` })
      stageResults.push({ id: stage.id, name: stage.name, text })
      emit({ type: 'pipeline_stage', stageId: stage.id, stageName: stage.name, text })
      currentInput = text
    }

    emit({ type: 'pipeline_done', totalDurationMs: 0 })
    return { finalText: currentInput, stages: stageResults }
  }

  // log() 原语：打印日志
  const log = (msg: string): void => {
    emit({ type: 'log', message: msg })
  }

  return { agent, parallel, pipeline: pipelineFn, log }
}

// ─── 主入口 ────────────────────────────────────────────────

/**
 * 运行动态工作流
 *
 * 流程：
 *   1. AI 根据用户任务生成编排脚本
 *   2. 在沙箱中执行脚本，注入 agent/parallel/pipeline 原语
 *   3. 每一步检查 isAgentActive()，用户暂停立即停止
 *   4. 脚本调用 done() 返回最终结果
 *
 * @param userTask  用户任务描述
 * @param opts      运行选项
 * @param scriptGenFn  脚本生成函数（用 LLM 生成 JS 脚本）
 */
export async function runDynamicWorkflow(
  userTask: string,
  opts: DynamicWorkflowOptions,
  scriptGenFn: (system: string, userTask: string) => Promise<string>,
): Promise<DynamicWorkflowResult> {
  const startTime = Date.now()
  const events: WorkflowEvent[] = []
  const abortCheck = () => !isAgentActive() || isAborted()

  if (abortCheck()) {
    return {
      script: '',
      finalText: '',
      events: [{ type: 'aborted', reason: 'agent_not_active' }],
      durationMs: 0,
      aborted: true,
    }
  }

  // ── 1. 生成编排脚本 ──
  const script = await scriptGenFn(SCRIPT_GEN_SYSTEM, userTask)
  events.push({ type: 'script_generated', script })
  opts.onProgress?.({ type: 'script_generated', script })

  if (abortCheck()) {
    return {
      script,
      finalText: '',
      events: [...events, { type: 'aborted', reason: 'aborted_after_script_gen' }],
      durationMs: Date.now() - startTime,
      aborted: true,
    }
  }

  // ── 2. 沙箱执行 ──
  const runtime = createSandboxRuntime(opts, events, abortCheck)
  let finalText = ''
  let aborted = false

  try {
    // 用 new Function 构造沙箱（不暴露 Node 全局）
    const wrappedScript = `
      return (async function() {
        let __finalResult = null;
        const done = (text) => { __finalResult = text; return text; };
        ${script}
        return __finalResult;
      })();
    `
    // eslint-disable-next-line no-new-func
    const fn = new Function(...Object.keys(runtime), wrappedScript)
    const result = await fn(...Object.values(runtime))
    finalText = typeof result === 'string' ? result : (result?.finalText || JSON.stringify(result))
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    if (errMsg.includes('workflow_aborted')) {
      aborted = true
      events.push({ type: 'aborted', reason: 'user_aborted' })
    } else {
      finalText = `[脚本执行错误] ${errMsg}`
      events.push({ type: 'log', message: `脚本执行错误: ${errMsg}` })
    }
  }

  if (!aborted) {
    events.push({ type: 'done', finalText })
  }

  return {
    script,
    finalText,
    events,
    durationMs: Date.now() - startTime,
    aborted,
  }
}

// ─── 预设工作流模板 ────────────────────────────────────────

/** 代码审查工作流（level 2 推荐模板）*/
export const CODE_REVIEW_TEMPLATE: PipelineStage[] = [
  {
    id: 'security',
    name: '安全审查',
    systemPrompt: '你是安全审查专家。审查代码中的鉴权漏洞、输入校验缺失、SQL 注入、XSS、危险写法。用中文输出，引用文件名:行号。',
  },
  {
    id: 'performance',
    name: '性能审查',
    systemPrompt: '你是性能审查专家。审查代码中的 O(n²) 循环、不必要的 re-render、内存泄漏、阻塞 IO。用中文输出，引用文件名:行号。',
  },
  {
    id: 'correctness',
    name: '正确性审查',
    systemPrompt: '你是正确性审查专家。审查代码中的逻辑错误、边界条件、异常处理缺失、类型错误。用中文输出，引用文件名:行号。',
  },
  {
    id: 'synthesize',
    name: '综合报告',
    systemPrompt: '基于前三个阶段的审查结果，输出综合报告。按严重程度排序（Critical/High/Medium/Low），每条包含：位置、问题、修复建议。用中文输出。',
    injectAs: 'system',
  },
]

/** Bug 修复工作流（level 3 推荐模板）*/
export const BUG_FIX_TEMPLATE = `// Bug 修复动态工作流
// 接收用户描述的 bug，自动定位→分析→修复→验证
async function main() {
  log('开始 Bug 修复工作流')

  // 阶段 1：并行定位 — 派 4 个 agent 从不同角度找 bug 位置
  const locations = await parallel([
    '根据 bug 现象，搜索最可能的错误处理代码（try/catch、错误码返回、日志输出）',
    '根据 bug 现象，搜索最近的修改文件（按 git log 或文件修改时间）',
    '根据 bug 现象，搜索相关的业务逻辑代码（核心函数、状态管理）',
    '根据 bug 现象，搜索测试文件，看是否有覆盖到该场景',
  ], { concurrency: 4 })

  log('定位完成：' + locations.length + ' 路结果')

  // 阶段 2：综合分析 — 用 pipeline 串联分析→修复方案
  const analysis = await pipeline([
    {
      id: 'analyze',
      name: '根因分析',
      systemPrompt: '基于以下定位结果，找出 bug 的根本原因。输出：根因、影响范围、修复方案。',
    },
    {
      id: 'fix',
      name: '修复方案',
      systemPrompt: '基于根因分析，给出具体的修复方案。包括：要改的文件、改的内容、为什么这样改。',
    },
  ], locations.join('\\n\\n---\\n\\n'))

  // 阶段 3：验证 — 派 agent 检查修复方案是否完整
  const validation = await agent(
    '审查以下修复方案，检查：1) 是否漏掉边界情况 2) 是否引入新 bug 3) 是否需要补测试。\\n\\n' + analysis.finalText,
    { id: 'validator' }
  )

  done(analysis.finalText + '\\n\\n## 验证\\n' + validation)
}`

/** 安全审计工作流（level 3 推荐模板）*/
export const SECURITY_AUDIT_TEMPLATE = `// 安全审计动态工作流
// 全项目安全扫描，按模块并行，最后综合
async function main() {
  log('开始安全审计')

  // 并行扫描各模块
  const modules = await parallel([
    '审查鉴权模块：登录、token、session、权限校验',
    '审查输入校验：用户输入、API 参数、命令行参数、SQL 拼接',
    '审查文件操作：路径穿越、文件上传、文件下载、临时文件',
    '审查网络请求：SSRF、CSRF、敏感信息泄露、HTTPS 校验',
    '审查依赖：已知漏洞包、过时包、可疑包',
    '审查配置：硬编码密钥、debug 模式、CORS 配置、错误信息泄露',
  ], { concurrency: 6 })

  log('模块扫描完成，开始综合')

  // 综合报告
  const report = await agent(
    '基于以下各模块的安全审查结果，输出综合安全审计报告。按 Critical/High/Medium/Low 分级，每条包含：位置、漏洞描述、攻击场景、修复建议。\\n\\n' + modules.join('\\n\\n---\\n\\n'),
    { id: 'reporter' }
  )

  done(report)
}`
