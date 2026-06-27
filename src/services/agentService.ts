// ════════════════════════════════════════════════════════════
// agentService — 封装 forgemeteor 的 runMainAgent
// ════════════════════════════════════════════════════════════
import { createClient } from '../core/api-client.ts'
import { runMainAgent } from '../core/agent/main.ts'
import { loadMemoryDoc, saveMemoryDoc } from '../core/agent/memory.ts'
import { resetFileHistory } from '../core/agent/file-history.ts'
import {
  retrieveRelevantNodes, formatRetrievalForPrompt, extractFromConversation,
} from '../core/agent/knowledgeGraph.ts'
import type { Message, Plan, HandoffPackage, ToolCall as ToolCallT, ToolResult, MemoryDocument } from '../core/types.ts'

export interface AgentState {
  messages: Message[]
  plan: Plan | null
  memoryDoc: MemoryDocument
  plusMode?: boolean
  /** 工作流等级（1=Rookie 单agent, 2=Pro 并行, 3=Veteran 动态工作流）。默认 1。*/
  workflowLevel?: 1 | 2 | 3
}

export interface AgentCallbacks {
  onStream?: (t: string, kind?: string) => void
  onToolStart?: (tc: ToolCallT) => void
  onToolEnd?: (tr: ToolResult) => void
  onPermission?: (tc: ToolCallT) => Promise<boolean>
  onRelay?: (handoff: HandoffPackage) => void
  onTrace?: (event: string, data: any) => void
  onMemoryStatus?: (status: 'start' | 'done', summary?: string) => void
  onPlanStep?: (plan: Plan) => void
  onContext?: (usage: number, round: number) => void
  signal?: AbortSignal
}

export interface AgentRunResult {
  messages: Message[]
  plan: Plan | null
  memoryDoc: MemoryDocument
  contextUsage: number
}

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** 创建初始 Agent 状态 */
export async function createInitialState(): Promise<AgentState> {
  resetFileHistory()
  // 新对话：空记忆。项目记忆由 main.ts 检测到用户消息涉及项目时加载。
  const memoryDoc = await loadMemoryDoc(null)
  return {
    messages: [],
    plan: null,
    memoryDoc,
  }
}

/** 运行一轮 Agent */
export async function runAgent(
  userMessage: string,
  state: AgentState,
  callbacks: AgentCallbacks,
): Promise<AgentRunResult> {
  const api = await createClient()

  // ─── 跨会话知识图谱：检索相关节点，注入 system 消息 ───
  // 让 agent 知道项目历史决策和相关概念，避免重复探索
  let augmentedMessage = userMessage
  try {
    const hits = retrieveRelevantNodes(userMessage, 6)
    if (hits.length > 0) {
      const memorySnippet = formatRetrievalForPrompt(hits)
      if (memorySnippet) {
        augmentedMessage = `${memorySnippet}\n\n---\n\n${userMessage}`
        callbacks.onTrace?.('kg_retrieved', {
          hitCount: hits.length,
          topLabels: hits.slice(0, 3).map(h => h.node.label),
        })
      }
    }
  } catch { /* 图谱缺失不影响主流程 */ }

  const result = await runMainAgent(api, augmentedMessage, state, callbacks)

  // 持久化记忆文档（项目路径由 runMainAgent 内部检测后已存到 state._projectPath）
  if (result.memoryDoc) {
    const projectPath = (state as any)._projectPath ?? null
    await saveMemoryDoc(result.memoryDoc, projectPath)
  }

  // ─── 跨会话知识图谱：从本轮对话抽取实体，增量更新 ───
  // 提取 user message + 最后一条 assistant 消息作为内容
  try {
    const lastAssistant = result.messages[result.messages.length - 1]
    const convContent = `${userMessage}\n\n${typeof lastAssistant?.content === 'string' ? lastAssistant.content : ''}`
    const stats = extractFromConversation(convContent, `session-${Date.now()}`)
    if (stats.nodesAdded > 0 || stats.edgesAdded > 0) {
      callbacks.onTrace?.('kg_updated', stats)
    }
  } catch { /* 抽取失败不影响主流程 */ }

  return {
    messages: result.messages,
    plan: result.plan ?? null,
    memoryDoc: result.memoryDoc,
    contextUsage: result.contextUsage,
  }
}
