// ============================================================
// builtin/deepseek.ts — DeepSeek Provider(OpenAI 兼容)
// ============================================================
// DeepSeek 是 OpenAI 兼容协议,直接复用 openai-compatible 工厂。
// 单独成文件是为了: 显式导出 deepseekProvider,并在 builtin/index.ts 注册。
// 模型: deepseek-v4-pro / deepseek-v4-flash。
// ============================================================
import { createOpenAICompatibleProvider } from './openai-compatible.ts'

export const deepseekProvider = createOpenAICompatibleProvider({
  id: 'deepseek',
  name: 'DeepSeek',
  defaultBaseURL: 'https://api.deepseek.com',
  defaultModel: 'deepseek-v4-pro',
  models: [
    { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
    { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' },
  ],
})
