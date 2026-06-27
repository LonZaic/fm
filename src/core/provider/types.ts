// ============================================================
// provider/types.ts — Provider 抽象的类型契约(单一事实来源)
// ============================================================
// 这里定义所有 Provider(内置 + 第三方)必须遵守的接口。
// api-client.ts 的 ChatParams/ChatResult/StreamChunk 从这里 re-export,
// 保持全项目单一类型来源,避免双份定义漂移。
//
// 设计目标:
//   - 内置 Provider(deepseek/anthropic/openai-compatible)实现此接口
//   - 第三方 Provider(~/.forgemeteor/providers/*.ts)实现此接口后被运行时加载
//   - api-client.createClient() 通过 registry 拿到 active Provider,调 createClient(creds)
//   - 上层(agentService/server/compaction)只认 createClient() 返回的 ProviderClient
// ============================================================

/** 聊天参数 — 所有服务商的统一入参格式 */
export interface ChatParams {
  model: string           // 模型名称（空=用默认）
  system: string          // 系统提示词
  messages: { role: string; content: string }[]  // 对话历史
  max_tokens: number      // 最大输出 token 数
  tools?: { name: string; description: string; input_schema: any }[]  // 工具定义
  signal?: AbortSignal    // 中断信号（用户点停止时触发）
  onStream?: (text: string) => void  // 流式回调（已废弃，用 async generator 代替）
}

/** 聊天结果 — 所有服务商的统一出参格式 */
export interface ChatResult {
  text: string            // AI 的文本回复
  reasoning?: string      // AI 的推理过程（DeepSeek R1/V4 支持）
  toolCalls: { id: string; name: string; input: Record<string, unknown> }[]  // 工具调用
  usage?: {               // Token 用量（从 API 返回，精确值）
    inputTokens: number
    outputTokens: number
    totalTokens: number
    // ── DeepSeek prefix cache（省token关键）──
    // 命中部分价格只有未命中的 1/5，追踪命中率才能算真实成本 + 优化提示
    promptCacheHitTokens?: number   // 命中 prefix cache 的 token 数
    promptCacheMissTokens?: number  // 未命中的 token 数（按全价计费）
  }
}

/** 流式输出的每一块数据 */
export interface StreamChunk {
  type: 'text' | 'reasoning' | '__end__'  // 文本 | 推理 | 结束
  content: string         // 当前块的内容
  reasoning?: string      // 推理内容
  toolCalls?: { id: string; name: string; input: Record<string, unknown> }[]  // 累积的工具调用
  usage?: {               // Token 用量（流结束时由 API 返回）
    inputTokens: number
    outputTokens: number
    totalTokens: number
    // ── DeepSeek prefix cache ──
    promptCacheHitTokens?: number
    promptCacheMissTokens?: number
  }
  finishReason?: string   // 结束原因: 'stop' | 'length'（截断）
}

/** 流式回调接口（已废弃，保留兼容） */
export interface StreamCallbacks {
  onText?: (text: string) => void
  onReasoning?: (text: string) => void
  onToolCall?: (tc: { id: string; name: string; input: Record<string, unknown> }) => void
}

// ─── Provider 抽象 ─────────────────────────────────────────

/** Provider 凭证:从 config.providers[id] 抽出的最小集合 */
export interface ProviderCredentials {
  apiKey: string
  baseURL: string
  model: string
}

/** Provider 创建的客户端 — 即 api-client.createClient() 的返回类型 */
export interface ProviderClient {
  chat: (params: ChatParams) => Promise<ChatResult>
  streamChat: (params: ChatParams) => AsyncGenerator<StreamChunk>
}

/** 模型描述 — 供 /model 列出可选项 */
export interface Model {
  id: string          // 模型标识(传给 API 的 model 字段)
  name: string        // 展示名
  providerId: string  // 所属 Provider id
}

/**
 * Provider 接口 — 内置与第三方均实现此接口。
 *
 * 第三方 Provider 文件(~/.forgemeteor/providers/*.ts)的 default export 必须满足此接口。
 * 字段说明:
 *   - id:         全局唯一,小写短标识(如 'azure-openai')。与 config.provider 对应。
 *   - name:       人类可读名(显示用)。
 *   - builtin:    true=内置,false=第三方(loader 设置)。
 *   - models:     该 Provider 支持的模型列表(供 /model 渲染)。
 *   - createClient: 用凭证构造客户端,返回 { chat, streamChat }。
 *   - defaultCredentials: 该 Provider 的默认 baseURL + model。/model 跨 provider 切换时,
 *                 若 config 里还没有该 provider 的凭证条目,用此默认值 bootstrap 一个
 *                 (apiKey 为空,需用户后续 / 配置)。第三方 Provider 应填此项。
 */
export interface Provider {
  id: string
  name: string
  builtin: boolean
  models: Model[]
  createClient: (creds: ProviderCredentials) => ProviderClient
  defaultCredentials?: {
    baseURL: string
    model: string
  }
}
