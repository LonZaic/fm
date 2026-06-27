// ============================================================
// builtin/openai-compatible.ts — OpenAI 兼容协议的通用 Provider
// ============================================================
// 适用: DeepSeek / Kimi / 智谱 / 千问 / OpenAI / 任何 OpenAI 兼容端点。
// 协议: POST {baseURL}/chat/completions, system 作为 messages[0], tools 用 function 包裹,
//       流式 SSE, 末尾 data: [DONE]。
//
// 通过 createOpenAICompatibleProvider(opts) 工厂生成具体 Provider 实例,
// 让 deepseek/moonshot/zhipu/qwen/openai 共用同一份实现,只差 id/name/baseURL/models。
// ============================================================
import type {
  Provider, ProviderClient, ProviderCredentials,
  ChatParams, ChatResult, StreamChunk,
} from '../types.ts'
import { throwApiError } from '../../apiErrors.js'

export interface OpenAICompatibleProviderOptions {
  id: string
  name: string
  defaultBaseURL: string
  defaultModel: string
  models: { id: string; name?: string }[]   // 可选模型列表
}

/**
 * 构造一个 OpenAI 兼容 Provider。
 * createClient(creds) 用传入凭证(来自 config.providers[id]),不自行读 config。
 */
export function createOpenAICompatibleProvider(opts: OpenAICompatibleProviderOptions): Provider {
  const models = opts.models.map(m => ({
    id: m.id,
    name: m.name ?? m.id,
    providerId: opts.id,
  }))

  return {
    id: opts.id,
    name: opts.name,
    builtin: true,
    models,
    defaultCredentials: {
      baseURL: opts.defaultBaseURL,
      model: opts.defaultModel,
    },
    createClient: (creds: ProviderCredentials): ProviderClient => {
      const apiKey = creds.apiKey || ''
      const baseURL = creds.baseURL || opts.defaultBaseURL
      const defaultModel = creds.model || opts.defaultModel

      return {
        // ── 非流式聊天 ─────────────────────────────────────
        chat: async (params: ChatParams): Promise<ChatResult> => {
          const resp = await fetch(`${baseURL}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model: params.model || defaultModel,
              // OpenAI 格式: system 是 messages 数组中的一条
              messages: [
                { role: 'system', content: params.system },
                ...params.messages,
              ],
              max_tokens: params.max_tokens,
              // OpenAI 格式: tools 用 type: 'function' 包裹
              tools: params.tools?.map(t => ({
                type: 'function',
                function: {
                  name: t.name,
                  description: t.description,
                  parameters: t.input_schema,
                },
              })),
            }),
            signal: params.signal,  // 支持 AbortSignal 中断
          })

          if (!resp.ok) {
            const err = await resp.text()
            throwApiError(resp.status, err)
          }

          const data = await resp.json() as any
          const choice = data.choices?.[0]      // OpenAI 格式: choices[0]
          const message = choice?.message

          let text = message?.content || ''
          const reasoning = message?.reasoning_content || ''  // DeepSeek 推理内容

          // 解析工具调用 — OpenAI 格式: message.tool_calls[]
          const toolCalls = message?.tool_calls?.map((tc: any) => ({
            id: tc.id,
            name: tc.function?.name || '',
            input: (() => {
              // 工具参数是 JSON 字符串，需要解析
              try { return JSON.parse(tc.function?.arguments || '{}') } catch { return {} }
            })(),
          })) || []

          // Token 用量
          const usage = data.usage
            ? {
                inputTokens: data.usage.prompt_tokens || 0,
                outputTokens: data.usage.completion_tokens || 0,
                totalTokens: data.usage.total_tokens || 0,
                // ── DeepSeek prefix cache 字段（OpenAI 兼容服务商可能不返回，安全取值）──
                promptCacheHitTokens: data.usage.prompt_cache_hit_tokens as number | undefined,
                promptCacheMissTokens: data.usage.prompt_cache_miss_tokens as number | undefined,
              }
            : undefined

          return { text, reasoning, toolCalls, usage }
        },

        // ── 流式聊天 ─────────────────────────────────────
        streamChat: async function* (params: ChatParams): AsyncGenerator<StreamChunk> {
          // 注意: stream: true 参数
          const resp = await fetch(`${baseURL}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model: params.model || defaultModel,
              messages: [
                { role: 'system', content: params.system },
                ...params.messages,
              ],
              max_tokens: params.max_tokens,
              stream: true,  // ← 关键: 开启流式
              tools: params.tools?.map(t => ({
                type: 'function',
                function: {
                  name: t.name,
                  description: t.description,
                  parameters: t.input_schema,
                },
              })),
            }),
            signal: params.signal,
          })

          if (!resp.ok) {
            const err = await resp.text()
            throwApiError(resp.status, err)
          }

          // ── SSE 流解析 ───────────────────────────────────

          const reader = resp.body?.getReader()
          if (!reader) throw new Error('无法读取响应流')

          const decoder = new TextDecoder()  // 字节 → 文本
          let buffer = ''                    // 缓冲区（处理跨 chunk 的不完整行）
          let fullText = ''                  // 累积的完整文本
          let fullReasoning = ''             // 累积的推理内容
          let streamUsage: { inputTokens: number; outputTokens: number; totalTokens: number; promptCacheHitTokens?: number; promptCacheMissTokens?: number } | null = null
          let streamFinishReason = ''        // finish_reason（用于截断检测）

          // tcMap: 按 index 追踪工具调用
          // DeepSeek 流式返回工具调用时，会分多个 chunk 逐步发送:
          //   chunk 1: { index: 0, id: "call_xxx" }
          //   chunk 2: { index: 0, function: { name: "read" } }
          //   chunk 3: { index: 0, function: { arguments: "{\"path" } }
          //   chunk 4: { index: 0, function: { arguments: "\":\"/src/main.ts\"}" } }
          // 所以需要累积 arguments 字符串，在流结束时一次性 parse
          const tcMap: Record<number, { id: string; name: string; arguments: string }> = {}

          // 循环读取流数据
          while (true) {
            const { done, value } = await reader.read()
            if (done) break

            // 解码字节 → 追加到缓冲区
            buffer += decoder.decode(value, { stream: true })
            // 按行分割
            const lines = buffer.split('\n')
            // 最后一行可能不完整（下一个 chunk 才补全），保留在缓冲区
            buffer = lines.pop() || ''

            for (const line of lines) {
              const trimmed = line.trim()
              if (trimmed.startsWith('data: ')) {
                const data = trimmed.slice(6)  // 去掉 "data: " 前缀

                // ── [DONE] 标记 → 流结束 ──
                if (data === '[DONE]') {
                  // 构建最终的工具调用列表
                  const toolCalls = Object.values(tcMap)
                    .filter(tc => tc.name)     // 过滤掉没有名字的（不完整的）
                    .map(tc => {
                      let input: Record<string, unknown> = {}
                      try { input = JSON.parse(tc.arguments || '{}') } catch { /* keep empty */ }
                      return { id: tc.id, name: tc.name, input }
                    })

                  // yield 最终结果（包含所有累积的数据）
                  yield {
                    type: '__end__',
                    content: fullText,
                    reasoning: fullReasoning,
                    toolCalls,
                    usage: streamUsage || undefined,
                    finishReason: streamFinishReason || '',
                  }
                  return  // 结束 generator
                }

                // ── 解析 JSON chunk ──
                try {
                  const json = JSON.parse(data)

                  // 提取 usage（DeepSeek 在最后一个 chunk 中返回）
                  if (json.usage) {
                    streamUsage = {
                      inputTokens: json.usage.prompt_tokens || 0,
                      outputTokens: json.usage.completion_tokens || 0,
                      totalTokens: json.usage.total_tokens || 0,
                      // ── DeepSeek prefix cache ──
                      promptCacheHitTokens: json.usage.prompt_cache_hit_tokens as number | undefined,
                      promptCacheMissTokens: json.usage.prompt_cache_miss_tokens as number | undefined,
                    }
                  }

                  // 提取 finish_reason（用于截断检测: 'length' = 输出被截断）
                  if (json.choices?.[0]?.finish_reason) {
                    streamFinishReason = json.choices[0].finish_reason
                  }

                  const delta = json.choices?.[0]?.delta

                  // ── 推理内容（DeepSeek R1/V4）→ 逐字流式 ──
                  if (delta?.reasoning_content) {
                    fullReasoning += delta.reasoning_content
                    yield { type: 'reasoning', content: delta.reasoning_content }
                  }

                  // ── 普通文本 → 逐字流式 ──
                  if (delta?.content) {
                    fullText += delta.content
                    yield { type: 'text', content: delta.content }
                  }

                  // ── 工具调用 delta → 累积（不 yield，等 [DONE] 时一次性构建）──
                  if (delta?.tool_calls) {
                    for (const tc of delta.tool_calls) {
                      const idx: number = tc.index ?? 0
                      // 初始化
                      if (!tcMap[idx]) tcMap[idx] = { id: '', name: '', arguments: '' }
                      // 累积: id 和 name 可能跨多个 chunk
                      if (tc.id) tcMap[idx].id = tc.id
                      if (tc.function?.name) tcMap[idx].name += tc.function.name
                      if (tc.function?.arguments) tcMap[idx].arguments += tc.function.arguments
                    }
                  }
                } catch {
                  // 跳过解析失败的 chunk（某些服务商会发注释行、心跳等）
                }
              }
            }
          }

          // ── 流意外结束（没有收到 [DONE]）──
          // 也要 yield 最终结果，不丢数据
          const toolCalls = Object.values(tcMap)
            .filter(tc => tc.name)
            .map(tc => {
              let input: Record<string, unknown> = {}
              try { input = JSON.parse(tc.arguments || '{}') } catch { /* keep empty */ }
              return { id: tc.id, name: tc.name, input }
            })
          yield {
            type: '__end__',
            content: fullText,
            reasoning: fullReasoning,
            toolCalls,
            usage: streamUsage || undefined,
            finishReason: streamFinishReason || '',
          }
        },
      }
    },
  }
}
