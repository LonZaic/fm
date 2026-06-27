// ============================================================
// provider/index.ts — Provider 子系统统一入口
// ============================================================
// ensureProvidersLoaded() 是对外唯一初始化函数:
//   1. 注册内置 Provider(幂等)
//   2. 加载第三方 Provider(~/.forgemeteor/providers/*.ts,幂等)
// api-client.createClient() 会先调 ensureProvidersLoaded(),再从 registry 取 active。
// ============================================================
import { registerBuiltinProviders, _resetBuiltinFlagForTest } from './builtin/index.ts'
import { loadCustomProviders, getLoadErrors, _resetLoaderForTest, getProvidersDir } from './loader.ts'
import { list, get, has, getActive, register, listModels, _clearRegistryForTest } from './registry.ts'
import type { Provider, Model } from './types.ts'

export type { Provider, Model, ProviderClient, ProviderCredentials, ChatParams, ChatResult, StreamChunk, StreamCallbacks } from './types.ts'
export { register, get, has, list, listModels, getActive, _clearRegistryForTest } from './registry.ts'
export { loadCustomProviders, getLoadErrors, getProvidersDir, _resetLoaderForTest } from './loader.ts'
export { registerBuiltinProviders, BUILTIN_PROVIDER_LIST, _resetBuiltinFlagForTest } from './builtin/index.ts'

let ensured = false

/**
 * 初始化 Provider 子系统(幂等):
 *   - 注册内置 Provider
 *   - 加载第三方 Provider
 * 多次调用安全,只真正执行一次。
 * 返回 { builtin, custom, errors } 供诊断。
 */
export async function ensureProvidersLoaded(): Promise<{ builtin: number; custom: number; errors: { file: string; error: string }[] }> {
  if (ensured) {
    return { builtin: list().filter(p => p.builtin).length, custom: list().filter(p => !p.builtin).length, errors: getLoadErrors() }
  }
  ensured = true
  const builtin = registerBuiltinProviders()
  const custom = await loadCustomProviders()
  return { builtin, custom, errors: getLoadErrors() }
}

/** 仅测试用: 重置 ensured 标志(配合 registry/loader 的 reset) */
export function _resetEnsuredForTest(): void {
  ensured = false
}
