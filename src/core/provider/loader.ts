// ============================================================
// provider/loader.ts — 运行时加载第三方 Provider
// ============================================================
// 扫描目录: ~/.forgemeteor/providers/*.ts  (与 config.json 同目录,保持一致)
// 加载方式: 动态 import() 每个 .ts 文件,取 default export 作为 Provider。
//
// 第三方 Provider 文件模板(~/.forgemeteor/providers/my-provider.ts):
//
//   import { createOpenAICompatibleProvider } from '../../../src/core/provider/builtin/openai-compatible.ts'
//   // 或自行实现 chat/streamChat
//   export default createOpenAICompatibleProvider({
//     id: 'my-provider',
//     name: '我的服务商',
//     defaultBaseURL: 'https://api.example.com/v1',
//     defaultModel: 'my-model',
//     models: [{ id: 'my-model' }],
//   })
//
// 错误处理: 单个文件加载失败只记录日志,不阻断其他 Provider / 不崩溃主进程。
// 幂等: loadCustomProviders() 内部用 loaded 标志,重复调用只扫描一次。
// ============================================================
import { existsSync, readdirSync } from 'fs'
import { join, extname } from 'path'
import { homedir } from 'os'
import { register, has } from './registry.ts'
import type { Provider } from './types.ts'
import { GLOBAL_DIR } from '../../constants/config.ts'

const PROVIDERS_DIR = join(GLOBAL_DIR, 'providers')

let loaded = false
const loadErrors: { file: string; error: string }[] = []

/** 自定义 Provider 目录(供诊断/测试用) */
export function getProvidersDir(): string {
  return PROVIDERS_DIR
}

/** 上次加载的错误列表(供 /doctor 或日志展示) */
export function getLoadErrors(): { file: string; error: string }[] {
  return [...loadErrors]
}

/** 判断一个对象是否"长得像" Provider(宽松校验,严格校验在 register 内做) */
function looksLikeProvider(obj: any): obj is Provider {
  return obj && typeof obj === 'object'
    && typeof obj.id === 'string'
    && typeof obj.name === 'string'
    && typeof obj.createClient === 'function'
}

/**
 * 扫描并加载所有第三方 Provider 文件。
 *
 * @returns 新增注册的 Provider 数量(已存在同 id 的不计)
 *
 * 行为:
 *   - 目录不存在 → 视为 0 个,不报错(用户没装第三方 Provider 是常态)
 *   - 文件扩展名 .ts/.js/.mjs 均尝试动态 import
 *   - default export 非 Provider → 记录错误,跳过
 *   - 动态 import 抛错 → 记录错误,跳过,继续下一个文件
 *   - 同 id 已注册(含内置) → 后者覆盖前者(允许第三方覆盖内置)
 */
export async function loadCustomProviders(): Promise<number> {
  if (loaded) return 0
  loaded = true

  if (!existsSync(PROVIDERS_DIR)) {
    return 0
  }

  let entries: string[] = []
  try {
    entries = readdirSync(PROVIDERS_DIR)
  } catch (e: any) {
    loadErrors.push({ file: '(dir)', error: `无法读取目录: ${e?.message || String(e)}` })
    return 0
  }

  let added = 0
  for (const entry of entries) {
    const ext = extname(entry).toLowerCase()
    if (!['.ts', '.js', '.mjs'].includes(ext)) continue   // 跳过 .md/.json/说明文件等
    const fullPath = join(PROVIDERS_DIR, entry)
    try {
      // 动态 import。tsx 运行时可直接加载 .ts;打包后若用 .js 也能加载。
      // 用 file URL 避免某些 bundler 把字符串当静态依赖分析
      const fileUrl = 'file:///' + fullPath.replace(/\\/g, '/')
      const mod: any = await import(fileUrl)
      const provider = mod?.default ?? mod
      if (!looksLikeProvider(provider)) {
        loadErrors.push({ file: entry, error: 'default export 不是合法 Provider(缺 id/name/createClient)' })
        continue
      }
      // 标记为非内置(loader 加载的统一打 builtin=false,即便文件里写成 true 也覆盖)
      const toRegister: Provider = { ...provider, builtin: false }
      register(toRegister)
      added++
    } catch (e: any) {
      loadErrors.push({ file: entry, error: e?.message || String(e) })
    }
  }
  return added
}

/** 仅测试用: 重置 loaded 标志 + 清空错误,允许重新扫描 */
export function _resetLoaderForTest(): void {
  loaded = false
  loadErrors.length = 0
}
