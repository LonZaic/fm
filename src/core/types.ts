// ============================================================
// ForgeMeteor（锻造流星）— 全部类型定义
// ============================================================
// 这个文件定义了整个项目使用的所有数据结构。
// 理解这些类型 = 理解了项目的数据模型。
// 就像建房子先看图纸，这些 interface/type 就是代码的"图纸"。
// ============================================================

// ─── 消息相关类型 ────────────────────────────────────────

/** 消息可以有4种角色 */
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool'

/**
 * 单条消息 — 对话的基本单位
 * 一次对话 = 多条 Message 组成的有序列表
 *
 * 用在哪: store.messages[] (前端), ctx.messages[] (后端),
 *         state.messages (传给 Agent), session DB 存储
 */
export interface Message {
  id: string          // 唯一标识，格式: "u-1234567890" (user) 或 "ai-1234567890" (assistant)
  role: MessageRole   // 谁发的: user=你, assistant=AI, system=系统通知, tool=工具结果
  content: string     // 消息文本内容
  timestamp: number   // 发送时间 (Unix 毫秒时间戳)
  reasoning?: string  // AI 的"思考过程"（DeepSeek 支持，Anthropic 支持）
  toolCalls?: ToolCall[]      // 这条消息中 AI 调用了哪些工具
  toolResults?: ToolResult[]  // 这些工具的执行结果
}

// ─── 工具调用相关类型 ────────────────────────────────────

/**
 * 工具调用 — AI 决定执行某个操作
 * 例如: AI 想读文件 → { id:"tc-1", name:"file_read", args:{ path:"/src/main.ts" } }
 */
export interface ToolCall {
  id: string                       // 工具调用的唯一ID，用于和 ToolResult 配对
  name: string                     // 工具名称: file_read / file_write / bash / glob / search / spawn_agent ...
  args: Record<string, unknown>    // 传给工具的参数，根据工具不同而不同
}

/**
 * 工具执行结果 — 工具执行完后返回的数据
 * 用 toolCallId 和对应的 ToolCall 配对
 */
export interface ToolResult {
  toolCallId: string  // 对应哪个 ToolCall (通过 id 配对)
  output: string      // 工具的输出内容（文件内容 / 命令输出 / 搜索结果等）
  isError?: boolean   // 是否执行出错
}

// ─── 计划相关类型 ─────────────────────────────────────────

/**
 * 计划步骤 — 计划中的一个待办项
 * 状态流转: pending → doing → done
 */
export interface PlanStep {
  id: string              // 步骤ID，如 "step-1", "step-2"
  description: string     // 步骤描述，如 "读取后端所有文件"
  status: 'pending' | 'doing' | 'done'  // 待做 | 正在做 | 已完成
}

/**
 * 计划 — 复杂任务的分步执行方案
 * 只有 complex 级别的任务才会生成计划（由 triage.ts 判断）
 */
export interface Plan {
  id: string          // 计划ID，如 "plan-1234567890"
  title: string       // 计划标题，如 "搭建学习平台后端"
  steps: PlanStep[]   // 步骤列表，按顺序排列
  createdAt: number   // 创建时间
}

// ─── 记忆相关类型 ─────────────────────────────────────────

/**
 * 记忆文档 — AI 对项目和用户的"长期记忆"
 * 保存在 .forgemeteor-memory.json 文件中
 * 每次对话后由 memoryAgentExtract() 自动更新
 *
 * 包含7个字段，每个字段记录一类信息:
 */
export interface MemoryDocument {
  projectGoal: string       // 项目目标 — 用户在做什么项目？如 "搭建AI学习平台"
  userWarnings: string[]    // 用户警告 — 用户明确说"不要xxx"的规则，如 ["不要改已有代码"]
  pastMistakes: string[]    // 过去的错误 — AI 犯过的错，下次避免，如 ["上次把yield当参数传了"]
  preferences: string       // 用户偏好 — 用户喜欢怎么工作，如 "喜欢先看计划再动手"
  techStack: string         // 技术栈 — 项目用什么技术，如 "FastAPI + SQLite + Vue3"
  conventions: string[]     // 代码规范 — 团队的编码约定，如 ["函数名用snake_case"]
  importantContext: string  // 重要上下文 — 用户最近说的长消息摘要
  originalIntent: string    // 用户原始意图 — 第一条消息的原文，即使经过很久对话和接力也不忘
  updatedAt: number         // 最后更新时间
  /** 工具结果缓存（只读工具同参数不重复执行，接力时带上） */
  toolCache?: Record<string, string>
}

/** 创建一个空的记忆文档（所有字段初始化为空） */
export function createEmptyMemoryDoc(): MemoryDocument {
  return {
    projectGoal: '',
    userWarnings: [],
    pastMistakes: [],
    preferences: '',
    techStack: '',
    conventions: [],
    importantContext: '',
    originalIntent: '',
    updatedAt: Date.now(),
  }
}

// ─── 权限相关类型 ─────────────────────────────────────────

/**
 * 权限请求 — 当 AI 想执行一个需要用户批准的操作时
 * 前端会弹出 PermissionDialog 让用户点同意/拒绝
 */
export interface PermissionPrompt {
  id: string          // 权限请求ID
  toolName: string    // 要执行什么工具，如 "bash"
  description: string // 工具描述，如 "执行终端 Shell 命令"
  details: string     // 具体参数摘要，如 "{\"command\":\"rm -rf /dangerous\"}"
  resolve: (approved: boolean) => void  // 回调函数: true=同意, false=拒绝
}

// ─── 应用状态相关类型 ─────────────────────────────────────

/** 应用当前处于什么模式 */
export type AppMode = 'chat' | 'plan-approval' | 'plan-supplement' | 'permission'

/**
 * 前端全局状态 — Pinia store 中保存的所有数据
 * 这是贯穿整个前端的状态结构
 */
export interface AppState {
  messages: Message[]             // 对话消息列表
  contextUsage: number            // 上下文使用百分比 (0-100)
  isRelaying: boolean             // 是否正在接力中
  plan: Plan | null               // 当前计划
  mode: AppMode                   // 当前模式
  memoryDoc: MemoryDocument        // 记忆文档
  permissionPrompt: PermissionPrompt | null  // 待审批的权限请求
}

// ─── 工具定义相关类型 ─────────────────────────────────────

/**
 * 工具定义 — 一个工具（功能）的完整描述
 * 每个工具 = 名称 + 描述 + 参数定义 + 执行函数
 * 所有工具在 tools/index.ts 中注册
 */
/** 工具参数 JSON Schema（精简版） */
export interface ToolParameters {
  type: string
  properties?: Record<string, {
    type: string
    description?: string
    items?: Record<string, unknown>
    enum?: unknown[]
  }>
  required?: string[]
}

export interface ToolDef {
  name: string                      // 工具名称，AI 通过这个名字调用工具
  description: string               // 工具描述，告诉 AI 这个工具是干什么的
  parameters: ToolParameters         // 参数 JSON Schema，定义工具接受哪些参数
  handler: (args: Record<string, unknown>) => Promise<string>  // 执行函数
  requiresPermission?: boolean      // 是否需要用户授权才能执行（如 bash/file_write）
}

// ─── RAG 记忆相关类型 ─────────────────────────────────────

/** RAG 记忆块 — 语义记忆的最小单位 */
export interface MemoryChunk {
  id: string                    // 记忆块ID
  content: string               // 记忆内容，如 "用户警告: 不要改已有代码"
  embedding: number[] | null    // 向量嵌入（用于语义搜索），null 表示未向量化
  source: 'conversation' | 'warning' | 'preference' | 'convention' | 'goal'  // 来源类型
  createdAt: number             // 创建时间
}

/** RAG 检索结果 — 一次语义搜索的返回 */
export interface MemorySearchResult {
  chunk: MemoryChunk  // 匹配到的记忆块
  score: number       // 相关度分数 (0-1)，越高越相关
}

// ─── 结构化输出 ────────────────────────────────────────────

/** 结构化输出的 JSON Schema 定义 */
export interface StructuredSchema {
  name: string                    // Schema 名称
  description?: string            // Schema 描述
  schema: Record<string, unknown> // JSON Schema 定义
  strict?: boolean                // 是否严格要求格式
}

// ─── Agent 追踪 ────────────────────────────────────────────

/** Agent 追踪 — 单步记录（一次 LLM 调用或工具调用） */
export interface TraceStep {
  id: string              // 步骤ID
  type: 'llm_call' | 'tool_call' | 'tool_result' | 'agent_spawn' | 'relay' | 'plan' | 'memory'
  timestamp: number       // 时间戳
  durationMs: number      // 耗时（毫秒）
  data: Record<string, unknown>  // 步骤数据
  tokenCount?: number     // 消耗的 token 数
}

/** Agent 追踪 — 完整链路（一次 runMainAgent 调用的所有步骤） */
export interface TraceSpan {
  id: string              // 链路ID
  name: string            // 链路名称
  steps: TraceStep[]      // 所有步骤
  startedAt: number       // 开始时间
  endedAt?: number        // 结束时间
  totalTokens: number     // 总 token 消耗
  metadata: Record<string, unknown>  // 元数据
}

// ─── 多 Agent 编排 ─────────────────────────────────────────

/** 并行 Agent 结果 */
export interface AgentResult {
  agentId: string            // Agent ID
  text: string               // Agent 的文本输出
  reasoning?: string         // Agent 的推理过程
  toolCalls: ToolCall[]      // 工具调用列表
  toolResults: ToolResult[]  // 工具结果列表
  trace: TraceSpan           // 追踪链路
  error?: string             // 错误信息
}

/** 多 Agent 投票结果 */
export interface VoteResult {
  winner: string              // 胜出的选项
  votes: { agentId: string; choice: string; confidence: number; reasoning: string }[]
  consensus: boolean          // 是否达成共识
}

// ─── 接力相关 ──────────────────────────────────────────────

/**
 * 接力包 — 上下文压缩后交给"下一个 AI 实例"的信息包
 *
 * 当上下文使用率达到 45% 时，当前 AI 会生成这个 HandoffPackage，
 * 下一个 AI 实例读取它来无缝继续工作，用户完全无感知。
 *
 * 这就是 CC (Claude Code) 的核心特性之一: 自动上下文接力
 */
export interface HandoffPackage {
  systemPrompt: string                    // 给新 AI 实例的系统提示词（包含对话摘要）
  conversationSummary: string             // 对话摘要（简短，用于UI显示）
  compressedMessages: { role: string; content: string }[]  // 压缩后的消息列表
  unfinishedPlan: Plan | null             // 未完成的计划
  planProgress?: {                        // 计划执行进度（用于接力后继续）
    total: number
    done: number
    doing: string | null
    pending: string[]
  }
  memoryDoc: MemoryDocument               // 当前记忆文档
  relevantMemories: MemorySearchResult[]  // 相关记忆
  relayedAt: number                       // 接力时间
  tokenCount: number                      // Token 数量
  // ═══ 接力时正在进行的工具调用（接力包核心改进）═══
  // 当接力发生时，可能有一个工具调用正在执行（比如 file_write 写了一半）。
  // 新实例需要知道这个状态，以便:
  //   1. 判断是否需要重试或回滚该工具调用
  //   2. 在对话历史中正确反映"上次中断在这里"
  inFlightToolCall?: {
    id: string                            // 工具调用 ID
    name: string                          // 工具名称
    args: Record<string, unknown>         // 工具参数
    status: 'pending' | 'executing' | 'partial'  // 状态
    partialResult?: string                // 部分结果（如果有）
  } | null
}

// ─── 情节记忆 (v3) ─────────────────────────────────────────

/** 记忆的四个层次 */
export type MemoryLayer = 'working' | 'episodic' | 'semantic' | 'procedural'

/**
 * 情节记忆 — 一次完整任务的记录
 *
 * 就像 AI 的"日记本"，每次完成任务后归档:
 *   - 做了什么？
 *   - 怎么做的？
 *   - 成功还是失败？
 *   - 学到了什么？
 *
 * 下次遇到类似任务时，可以检索这些记录来复用成功方案、避免重复错误
 */
export interface Episode {
  id: string                // 情节ID
  taskSummary: string       // 任务摘要（AI 生成，20字以内）
  userRequest: string       // 用户的原始请求（截断到500字符）
  approach: string[]        // 采用的方案步骤
  result: string            // 最终结果摘要
  outcome: 'success' | 'failure' | 'partial'  // 成功 / 失败 / 部分完成
  toolsUsed: string[]       // 使用了哪些工具
  lessons: string[]         // 关键发现/教训
  tags: string[]            // 标签（自动提取），如 ["文件创建", "配置"]
  embedding: number[] | null // 向量嵌入（用于语义检索相似任务）
  createdAt: number         // 创建时间
}

/** 情节检索结果 */
export interface EpisodeMatch {
  episode: Episode      // 匹配到的情节
  score: number         // 匹配分数 (0-1)
  matchReason: string   // 为什么匹配？如 "标签匹配: 文件创建, 命令行"
}

/**
 * 四层记忆上下文 — 聚合了所有记忆层的信息
 *
 * 每次收到用户消息时，系统从四个层面检索相关记忆，
 * 然后注入到 system prompt 中，让 AI "记住" 之前的事情
 */
export interface MemoryContext {
  working: {                          // 第一层: 工作记忆（当前任务状态）
    plan: Plan | null                 //   当前计划
    recentMessages: Message[]         //   最近10条消息
  }
  episodic: EpisodeMatch[]            // 第二层: 情节记忆（相似历史任务）
  semantic: MemorySearchResult[]      // 第三层: 语义记忆（RAG 检索的相关片段）
  procedural: {                       // 第四层: 程序记忆（成功工具的搭配模式）
    pattern: string                   //   模式描述
    tools: string[]                   //   使用的工具组合
    successRate: number               //   成功率
  }[]
}
