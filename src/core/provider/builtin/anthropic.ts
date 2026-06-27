// ============================================================
// builtin/anthropic.ts — Anthropic 原生 Provider(官方 SDK)
// ============================================================
// 协议: 用 @anthropic-ai/sdk 调 /v1/messages, system 是独立参数, content 是 blocks[]。
// 模型: claude-sonnet-4-6 / claude-opus-4-6 / claude-haiku-4-6。
// ============================================================
import Anthropic from '@anthropic-ai/sdk'
import type {
  Provider, ProviderClient, ProviderCredentials,
  ChatParams, ChatResult, StreamChunk,
} from '../types.ts'

/** Anthropic 可选模型 */
const ANTHROPIC_MODELS = [
  { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
  { id: 'claude-opus-4-6', name: 'Claude Opus 4.6' },
  { id: 'claude-haiku-4-6', name: 'Claude Haiku 4.6' },
]

export const anthropicProvider: Provider = {
  id: 'anthropic',
  name: 'Anthropic (Claude)',
  builtin: true,
  models: ANTHROPIC_MODELS.map(m => ({ ...m, providerId: 'anthropic' })),
  defaultCredentials: {
    baseURL: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-6',
  },
  createClient: (creds: ProviderCredentials): ProviderClient => {
    const client = new Anthropic({
      apiKey: creds.apiKey,
      baseURL: creds.baseURL,
    })
    const defaultModel = creds.model || 'claude-sonnet-4-6'

    return {
      // ── 非流式聊天 ─────────────────────────────────────
      chat: async (params: ChatParams): Promise<ChatResult> => {
        const resp = await client.messages.create({
          model: params.model || defaultModel,
          max_tokens: params.max_tokens,
          system: params.system,  // Anthropic: system 是独立参数
          messages: params.messages.map(m => ({
            role: m.role as 'user' | 'assistant',
            content: m.content,
          })),
          tools: params.tools?.map(t => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
          })),
        })

        // 解析 Anthropic 响应 — content 是 blocks 数组
        let text = ''
        const toolCalls: { id: string; name: string; input: Record<string, unknown> }[] = []

        for (const block of resp.content) {
          if (block.type === 'text') {
            text += block.text          // 普通文本块
          } else if (block.type === 'tool_use') {
            toolCalls.push({            // 工具调用块
              id: block.id,
              name: block.name,
              input: (block.input || {}) as Record<string, unknown>,
            })
          }
        }

        // Anthropic 返回精确的 token 用量
        const usage = resp.usage
          ? {
              inputTokens: resp.usage.input_tokens || 0,
              outputTokens: resp.usage.output_tokens || 0,
              totalTokens: (resp.usage.input_tokens || 0) + (resp.usage.output_tokens || 0),
            }
          : undefined
        return { text, reasoning: '', toolCalls, usage }
      },

      // ── 流式聊天 ─────────────────────────────────────
      streamChat: async function* (params: ChatParams): AsyncGenerator<StreamChunk> {
        let fullText = ''
        // tcMap: 按 index 追踪工具调用（流式块可能不按顺序到达）
        const tcMap: Record<number, { id: string; name: string; input: Record<string, unknown> }> = {}

        // Anthropic 流式 API
        const stream = client.messages.stream({
          model: params.model || defaultModel,
          max_tokens: params.max_tokens,
          system: params.system,
          messages: params.messages.map(m => ({
            role: m.role as 'user' | 'assistant',
            content: m.content,
          })),
          tools: params.tools?.map(t => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
          })),
        })

        // 遍历流式事件
        for await (const event of stream) {
          // 💰 用户暂停/退出 → 立即中止流，不再继续接收（省 token）
          if (params.signal?.aborted) {
            try { stream.controller.abort() } catch {}
            break
          }
          if (event.type === 'content_block_delta') {
            const delta = event.delta as any
            if (delta.type === 'text_delta') {
              fullText += delta.text
              yield { type: 'text', content: delta.text }  // 逐字 yield
            }
          } else if (event.type === 'content_block_start') {
            const block = event.content_block as any
            if (block.type === 'tool_use') {
              // 工具调用开始 → 记录基本信息
              tcMap[block.index || 0] = {
                id: block.id,
                name: block.name,
                input: {},
              }
            }
          }
          // content_block_stop: 一个 block 结束（文本或工具调用）
        }

        // 流结束 → yield 最终结果
        yield {
          type: '__end__',
          content: fullText,
          reasoning: '',
          toolCalls: Object.values(tcMap),
        }
      },
    }
  },
}
