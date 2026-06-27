// ============================================================
// provider/registry.ts — Provider 注册表(内存态)
// ============================================================
// 内置 Provider 在启动时 register(),第三方 Provider 由 loader 扫描后 register()。
// api-client.createClient() 通过 getActive() 拿到当前 config.provider 对应的实例。
//
// 注册表是进程内单例,不持久化;真正的"哪个 provider 激活"由 config-store 的
// config.provider 字段决定(持久化在 ~/.forgemeteor/config.json)。
// ============================================================
import type { Provider, Model } from './types.ts'
import { loadConfig } from '../config-store.js'

const providers = new Map<string, Provider>()

/**
 * 注册一个 Provider。同 id 后注册覆盖先注册(允许第三方覆盖内置)。
 * 校验 id/name/createClient 必填,缺字段抛错(快速暴露第三方文件写错)。
 */
export function register(provider: Provider): void {
  if (!provider?.id) throw new Error('Provider 注册失败: 缺少 id')
  if (!provider.name) throw new Error(`Provider "${provider.id}" 注册失败: 缺少 name`)
  if (typeof provider.createClient !== 'function') {
    throw new Error(`Provider "${provider.id}" 注册失败: 缺少 createClient`)
  }
  // models 缺省为空数组(第三方可能不在 Provider 上列模型,靠 config 里 model 字段)
  if (!Array.isArray(provider.models)) provider.models = []
  providers.set(provider.id, provider)
}

/** 是否已注册某 id */
export function has(id: string): boolean {
  return providers.has(id)
}

/** 取单个 Provider,不存在返回 null */
export function get(id: string): Provider | null {
  return providers.get(id) ?? null
}

/** 列出所有已注册 Provider(按 id 排序,稳定输出供 /model 渲染) */
export function list(): Provider[] {
  return Array.from(providers.values()).sort((a, b) => a.id.localeCompare(b.id))
}

/** 列出所有 Provider 的所有 Model(平铺,供 /model 跨 provider 选择) */
export function listModels(): Model[] {
  const out: Model[] = []
  for (const p of providers.values()) {
    for (const m of p.models) out.push(m)
  }
  return out
}

/**
 * 取当前激活的 Provider(读 config.provider)。
 * - config.provider 为空 / 对应 Provider 未注册 → 返回 null(上层走 fallback 或提示配置)
 * - 注意: 此函数读磁盘 config,调用方应缓存结果避免热路径频繁 IO
 */
export async function getActive(): Promise<Provider | null> {
  const config = await loadConfig()
  if (!config.provider) return null
  return providers.get(config.provider) ?? null
}

/** 清空注册表(仅测试用) */
export function _clearRegistryForTest(): void {
  providers.clear()
}
