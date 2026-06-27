// ============================================================
// builtin/index.ts — 注册所有内置 Provider
// ============================================================
// 在 ensureProvidersLoaded() 中调用一次 registerBuiltinProviders()。
// 之后 loader 再加载第三方 Provider(~/.forgemeteor/providers/*.ts)。
//
// 内置 Provider 元数据(id/name/baseURL/models)在此声明,作为新的单一事实来源。
// (config-store 的 BUILTIN_PROVIDERS/PROVIDER_MODELS 保留供旧配置 UI 使用,不冲突。)
// ============================================================
import { register } from '../registry.ts'
import type { Provider } from '../types.ts'
import { anthropicProvider } from './anthropic.ts'
import { deepseekProvider } from './deepseek.ts'
import { createOpenAICompatibleProvider } from './openai-compatible.ts'

// 其余 OpenAI 兼容内置 Provider(openai/moonshot/zhipu/qwen)
const openaiProvider = createOpenAICompatibleProvider({
  id: 'openai',
  name: 'OpenAI',
  defaultBaseURL: 'https://api.openai.com/v1',
  defaultModel: 'gpt-4o',
  models: [
    { id: 'gpt-4o', name: 'GPT-4o' },
    { id: 'gpt-4o-mini', name: 'GPT-4o mini' },
    { id: 'o1', name: 'o1' },
    { id: 'o1-mini', name: 'o1 mini' },
  ],
})

const moonshotProvider = createOpenAICompatibleProvider({
  id: 'moonshot',
  name: '月之暗面 (Kimi)',
  defaultBaseURL: 'https://api.moonshot.cn/v1',
  defaultModel: 'moonshot-v1-128k',
  models: [
    { id: 'moonshot-v1-128k', name: 'Moonshot v1 128k' },
    { id: 'moonshot-v1-32k', name: 'Moonshot v1 32k' },
    { id: 'moonshot-v1-8k', name: 'Moonshot v1 8k' },
  ],
})

const zhipuProvider = createOpenAICompatibleProvider({
  id: 'zhipu',
  name: '智谱 (GLM)',
  defaultBaseURL: 'https://open.bigmodel.cn/api/paas/v4',
  defaultModel: 'glm-4',
  models: [
    { id: 'glm-4', name: 'GLM-4' },
    { id: 'glm-4-air', name: 'GLM-4 Air' },
    { id: 'glm-4-flash', name: 'GLM-4 Flash' },
  ],
})

const qwenProvider = createOpenAICompatibleProvider({
  id: 'qwen',
  name: '通义千问',
  defaultBaseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  defaultModel: 'qwen-max',
  models: [
    { id: 'qwen-max', name: 'Qwen Max' },
    { id: 'qwen-plus', name: 'Qwen Plus' },
    { id: 'qwen-turbo', name: 'Qwen Turbo' },
  ],
})

/** 所有内置 Provider 列表(顺序稳定) */
export const BUILTIN_PROVIDER_LIST: Provider[] = [
  anthropicProvider,
  deepseekProvider,
  openaiProvider,
  moonshotProvider,
  zhipuProvider,
  qwenProvider,
]

let builtinRegistered = false

/**
 * 注册所有内置 Provider(幂等,重复调用安全)。
 * 返回注册数量(供诊断/日志)。
 */
export function registerBuiltinProviders(): number {
  if (builtinRegistered) return BUILTIN_PROVIDER_LIST.length
  for (const p of BUILTIN_PROVIDER_LIST) {
    register(p)
  }
  builtinRegistered = true
  return BUILTIN_PROVIDER_LIST.length
}

/** 仅测试用: 重置内置注册标志(配合 registry._clearRegistryForTest) */
export function _resetBuiltinFlagForTest(): void {
  builtinRegistered = false
}
