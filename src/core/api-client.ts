// ============================================================
// API 客户端适配层 — 统一入口,内部走 Provider 抽象
// ============================================================
// 这个模块曾经直接内联 Anthropic SDK + OpenAI fetch 两套实现。
// 阶段4 之后,真正的实现搬到 src/core/provider/builtin/*,
// 此文件只做"选 Provider + 喂凭证"的薄编排:
//
//   createClient()
//     └─ ensureProvidersLoaded()           注册内置 + 加载第三方
//     └─ registry.get(config.provider)     取当前 Provider
//     └─ provider.createClient(creds)      拿到 { chat, streamChat }
//
// 类型 ChatParams/ChatResult/StreamChunk 的权威定义在 provider/types.ts,
// 此处 re-export 保持现有 `from './api-client.js'` 导入不破坏。
//
// 保留 fallback: 若 registry 没有当前 provider 的实现(理论上不会发生,
// 因内置已覆盖全部 BUILTIN_PROVIDERS id),走 createLegacyClient()
// 把未知 provider 当作通用 OpenAI 兼容端点处理,行为与旧版一致。
// ============================================================

import { getActiveProvider, loadConfig } from './config-store.js'
import { ensureProvidersLoaded } from './provider/index.ts'
import * as registry from './provider/registry.ts'
import { createOpenAICompatibleProvider } from './provider/builtin/openai-compatible.ts'
import { anthropicProvider } from './provider/builtin/anthropic.ts'
import type {
  ChatParams, ChatResult, StreamChunk, StreamCallbacks,
  ProviderClient, ProviderCredentials,
} from './provider/types.ts'

// ─── 类型 re-export(保持现有导入路径可用)─────────────────
export type { ChatParams, ChatResult, StreamChunk, StreamCallbacks }

// ─── 客户端工厂 ────────────────────────────────────────────

/**
 * 创建统一的 API 客户端。
 *
 * 主路径: 通过 Provider 注册表拿到当前激活 Provider,调其 createClient(creds)。
 * 上层(agentService/server/compaction 等)只认返回的 { chat, streamChat }。
 *
 * 返回类型 ProviderClient = { chat, streamChat },与旧版完全一致。
 */
export async function createClient(): Promise<ProviderClient> {
  await ensureProvidersLoaded()

  const config = await loadConfig()
  const providerId = config.provider
  const provider = providerId ? registry.get(providerId) : null
  const credsEntry = providerId ? config.providers[providerId] : undefined

  // 主路径: registry 命中 + 凭证存在 → 走 Provider 接口(含第三方自定义实现)
  if (provider && credsEntry) {
    const creds: ProviderCredentials = {
      apiKey: credsEntry.apiKey,
      baseURL: credsEntry.baseURL,
      model: credsEntry.model,
    }
    return provider.createClient(creds)
  }

  // fallback: registry 未命中,按旧版逻辑直连
  return createLegacyClient()
}

/**
 * Legacy fallback — registry 没有当前 provider 实现时使用。
 *
 * 行为与阶段4 之前的旧 createClient() 完全一致:
 *   - config.provider === 'anthropic' → 用 anthropic builtin Provider 的实现
 *   - 其余 → 当作通用 OpenAI 兼容端点
 *
 * 注意: 这里直接复用 builtin Provider 的实现,不重复 fetch/SDK 逻辑,
 * 保证"fallback"与"主路径"走同一份代码,杜绝双份漂移。
 */
async function createLegacyClient(): Promise<ProviderClient> {
  const provider = await getActiveProvider()
  const config = await loadConfig()
  const isAnthropic = config.provider === 'anthropic'

  if (isAnthropic && provider) {
    return anthropicProvider.createClient({
      apiKey: provider.apiKey,
      baseURL: provider.baseURL,
      model: provider.model,
    })
  }

  // OpenAI 兼容 fallback
  const baseURL = provider?.baseURL || 'https://api.deepseek.com'
  const model = provider?.model || 'deepseek-chat'
  const apiKey = provider?.apiKey || ''
  const tmp = createOpenAICompatibleProvider({
    id: '_legacy',
    name: 'Legacy',
    defaultBaseURL: baseURL,
    defaultModel: model,
    models: [],
  })
  return tmp.createClient({ apiKey, baseURL, model })
}
