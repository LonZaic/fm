// ============================================================
// spawn_agent 工具 — 让主 Agent 派生子 Agent 并行工作
//
// CC-style: 主 Agent 通过 AgentTool 派 worker。
// 子 Agent 只能读文件、搜索，不能写。
// 多个子 Agent 可在同一轮并行执行。
//
// 隔离规则:
//   - 探索类子 Agent: 只读 (read_file/glob/search) → 安全并行
//   - 写入类子 Agent: 需要 worktree 隔离或主 Agent 逐一执行
// ============================================================
import type { ToolDef } from '../types.js'
import { spawnSubAgent } from '../agent/orchestrator.js'
import { createBlackboard, type Blackboard } from '../agent/blackboard.js'
import { fileReadTool } from './file.js'
import { globTool } from './glob.js'
import { searchTool } from './search.js'
import { captureEpoch, isStale, maybeReconcile } from '../session/context-epoch.js'

// 存储活跃的子 Agent 结果和事件回调
let activeSubAgents: Map<string, {
  task: string
  startTime: number
  resolve: (result: string) => void
}> = new Map()

// 全局事件发射器（由 chat.ts 设置）
type AgentEventFn = (event: string, data: any) => void
let onAgentEvent: AgentEventFn | null = null

export function setAgentEventEmitter(fn: AgentEventFn) {
  onAgentEvent = fn
}

// 当前会话 ID（由 chat.ts 在每轮 runMainAgent 前设置,用于 epoch 过期检测）
let currentSessionId: string | null = null

/** 设置当前会话 ID —— chat.ts 在调用 runMainAgent 前调用 */
export function setCurrentSessionId(sessionId: string | null) {
  currentSessionId = sessionId
}

export function getActiveSubAgents(): string[] {
  return Array.from(activeSubAgents.keys())
}

export const spawnAgentTool: ToolDef = {
  name: 'spawn_agent',
  description: `派生子 Agent 并行处理"复杂分析"子任务。子 Agent 是独立的 AI 实例，有自己的上下文。

⚠️ 重要：读文件不要用 spawn_agent！
- 读文件你自己用 file_read × N 在一条消息里并行发，不要派子 agent。
- spawn_agent 只用于"复杂并行分析"，不用于读文件。

使用场景（仅限以下）:
- 并行审查代码的不同维度（安全/性能/正确性/可维护性）
- 同时从不同角度分析一个复杂问题（如架构评估 + 依赖分析 + 风险评估）
- 探索需要独立推理的子任务（不是简单读文件）

禁止场景:
- ❌ 读 N 个文件 → 自己用 file_read × N 并行，不派子 agent
- ❌ 搜索代码 → 自己用 glob/search，不派子 agent
- ❌ 简单信息收集 → 自己直接调工具

重要规则:
- 子 Agent 只能执行只读操作（read_file、glob、search），不能写入
- 一次最多派 4 个子 Agent
- 每个子 Agent 用自己的话总结分析结论
- 子 Agent 的结果会直接返回，你负责综合所有结果

参数示例:
{"agents": [{"task": "从安全性角度审查 E:/project/src/auth/ 模块，找出潜在漏洞"}, {"task": "从性能角度审查 E:/project/src/api/ 模块，找出瓶颈"}]}

## 子Agent任务编写技巧
- ✅ 好任务：明确的分析维度 + 目标路径
  \`"从安全性角度审查 E:/project/src/auth/login.ts，找出潜在漏洞"\`
- ❌ 差任务：只是读文件
  \`"读 login.ts"\`（这种你自己 file_read 就行）
- ✅ 每个子 Agent 负责一个分析维度，不是负责读一个文件
- ✅ 任务描述里写清楚"分析什么"：安全性？性能？架构？风险？

## 子Agent限制
- 只读操作（file_read, glob, search）— 不能写文件、不能跑命令
- 一次最多派 4 个
- 子 Agent 有独立上下文，看不到你的对话历史
- 返回结果会被截断（长输出只保留摘要给小模型处理）`,
  parameters: {
    type: 'object',
    properties: {
      agents: {
        type: 'array',
        description: '子 Agent 列表，每个包含 task 字段',
        items: {
          type: 'object',
          properties: {
            task: { type: 'string', description: '子 Agent 要完成的任务，一句话描述' },
          },
          required: ['task'],
        },
      },
    },
    required: ['agents'],
  },
  handler: async (args) => {
    const agentTasks = (args.agents as Array<{ task: string }>) || []
    if (!agentTasks.length) return '错误: 缺少 agents 参数'

    if (agentTasks.length > 4) {
      return `最多派 4 个子 Agent，收到了 ${agentTasks.length} 个`
    }

    // ─── 拦截：纯读文件任务不允许派子 agent ───
    // 用户要求：读文件自己并行 file_read × N，不派子 agent
    // 检测 task 里只是"读文件/看文件/查看文件"的，直接拒绝
    const readFilePattern = /^(读|看|查看|查看一下|看一下|读取|打开)\s*[A-Za-z]:[\\/]|^(读|看|查看|读取|打开)\s*\/|读.*文件|看.*代码|查看.*文件/i
    const pureReadTasks = agentTasks.filter(a => readFilePattern.test(a.task.trim()))
    if (pureReadTasks.length > 0) {
      return `❌ 读文件不要派子 agent！你自己用 file_read × N 在一条消息里并行发即可。

检测到 ${pureReadTasks.length} 个纯读文件任务，例如：
${pureReadTasks.slice(0, 2).map(a => `  - "${a.task.slice(0, 60)}"`).join('\n')}

正确做法：在一条消息里同时发多个 file_read 工具调用，每个调用读一个文件。`
    }

    const apiKey = process.env.DEEPSEEK_API_KEY || process.env.ANTHROPIC_API_KEY || ''
    const model = process.env.FORGEMETEOR_MODEL || 'deepseek-chat'

    // 优先从 config-store 读取（网页版配置存在 ~/.forgemeteor/config.json）
    let actualApiKey = apiKey
    let actualModel = model
    let actualBaseURL = process.env.FORGEMETEOR_API_BASE || ''
    try {
      const { getActiveProvider } = await import('../config-store.js')
      const provider = await getActiveProvider()
      if (provider) {
        actualApiKey = provider.apiKey
        actualModel = provider.model
        actualBaseURL = provider.baseURL || actualBaseURL
      }
    } catch { /* 降级到 env */ }
    // 传给 orchestrator 的 baseURL 通过 env 注入（spawnSubAgent 读 env）
    if (actualBaseURL) process.env.FORGEMETEOR_API_BASE = actualBaseURL

    const results: string[] = []

    // 子 Agent 可调用的只读工具（复用主 Agent 工具实现）
    const readOnlyTools = [fileReadTool, globTool, searchTool]

    // ═══ 共享黑板: 同一轮的多个子 Agent 共享一个黑板 ═══
    // 子 Agent 的发现会写入黑板，后续启动的子 Agent 能读到（虽然这里是并行启动，
    // 但黑板仍用于最终汇总时去重和综合）
    const blackboard: Blackboard = createBlackboard()

    // ═══ epoch 捕获: 子 agent 执行期间主会话可能被改(用户发新消息/自动压缩)
    // 记录父 epoch,完成后检查是否过期,过期则触发 reconcile
    const sid = currentSessionId
    const parentEpoch = sid ? captureEpoch(sid) : 0

    // 并行执行所有子 Agent
    const promises = agentTasks.map(async (at, idx) => {
      const agentId = `sub-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 4)}`

      onAgentEvent?.('agent_spawn', {
        agentId,
        parentId: 'main',
        task: at.task,
        time: Date.now(),
      })

      const startTime = Date.now()
      try {
        const result = await spawnSubAgent({
          task: at.task,
          apiKey: actualApiKey,
          model: actualModel,
          maxTokens: 4096,
          readOnlyTools,
          blackboard,  // 传入共享黑板
          agentId,
          onProgress: (event: any) => {
            // 转发子 Agent 事件
            onAgentEvent?.('agent_progress', {
              agentId,
              ...event,
            })
          },
        })

        onAgentEvent?.('agent_done', {
          agentId,
          output: result.text?.slice(0, 500),
          durationMs: Date.now() - startTime,
        })

        // CC-style: 只返回摘要给主Agent，不污染主上下文
        // 子Agent的完整思考过程在主Agent上下文里看不到
        const summary = result.text
          ? result.text.slice(0, 200).replace(/\n/g, ' ')
          : '(无输出)'
        return `[${agentId}] ${at.task}\n摘要: ${summary}${result.text && result.text.length > 200 ? '...(完整结果已存档)' : ''}`
      } catch (e: any) {
        onAgentEvent?.('agent_done', {
          agentId,
          error: e.message,
          durationMs: Date.now() - startTime,
        })
        return `[${agentId}] ${at.task}\n错误: ${e.message}`
      }
    })

    const outputs = await Promise.all(promises)

    // ═══ epoch 过期检测: 子 agent 跑完后看主会话是否被改过 ═══
    let staleNote = ''
    if (sid && isStale(sid, parentEpoch)) {
      // 主会话已变(用户发了新消息 / 自动压缩 / plan 更新)
      // 子 agent 的结果基于旧快照,标注过期让主 agent 知情
      staleNote = `\n\n⚠️ [epoch] 子 agent 执行期间主会话已变更(epoch ${parentEpoch} → 已过期),上述结果可能基于旧上下文,请结合最新状态综合判断。`
      onAgentEvent?.('agent_stale', {
        sessionId: sid,
        parentEpoch,
        message: '主会话在子 agent 执行期间被改动',
      })
      // 触发已注册的 reconciler(由 chat.ts / 上层注册具体合并策略)
      maybeReconcile(sid, parentEpoch, { outputs, blackboard }).catch(() => {
        // reconciler 失败不影响返回结果
      })
    }

    // ═══ 黑板汇总: 如果黑板有发现，附加到结果末尾 ═══
    let bbSummary = ''
    if (blackboard.size() > 0) {
      const { formatBlackboardSummary } = await import('../agent/blackboard.js')
      bbSummary = '\n\n---\n\n' + formatBlackboardSummary(blackboard)
    }

    return `## 子 Agent 并行执行结果 (${outputs.length}个)\n\n${outputs.join('\n\n---\n\n')}${bbSummary}${staleNote}`
  },
}
