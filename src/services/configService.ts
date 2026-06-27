// ════════════════════════════════════════════════════════════
// configService — 封装 forgemeteor 的 config-store
// ════════════════════════════════════════════════════════════
import { loadConfig, saveConfig, getActiveProvider, setProviderKey, BUILTIN_PROVIDERS, PROVIDER_MODELS, type AppConfig, type ProviderConfig } from '../core/config-store.ts'
import { CONFIG_FILE } from '../constants/config.ts'

// 重新导出，供 TUI 层使用
export { BUILTIN_PROVIDERS, PROVIDER_MODELS, type AppConfig, type ProviderConfig, loadConfig, saveConfig, setProviderKey };

export interface ApiConfig {
  apiKey: string
  baseURL: string
  model: string
  provider: string
}

/** 获取当前 API 配置 */
export async function getApiConfig(): Promise<ApiConfig | null> {
  const provider = await getActiveProvider()
  if (!provider) return null
  return {
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
    model: provider.model,
    provider: '',
  }
}

/** 保存 API 配置（通过 setProviderKey）*/
export async function saveApiConfig(providerId: string, apiKey: string, model?: string): Promise<void> {
  await setProviderKey(providerId, apiKey, model)
}

/** 检查是否已配置 */
export async function isConfigured(): Promise<boolean> {
  const provider = await getActiveProvider()
  return !!provider?.apiKey
}

/** 获取所有内置服务商列表 */
export function getProviders(): { id: string; name: string; baseURL: string; model: string }[] {
  return Object.entries(BUILTIN_PROVIDERS).map(([id, p]) => ({
    id,
    name: p.name,
    baseURL: p.baseURL,
    model: p.model,
  }))
}

/** 获取配置文件路径 */
export function getConfigPath(): string {
  return CONFIG_FILE
}
