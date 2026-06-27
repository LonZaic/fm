// ============================================================
// 配置存储 — API 服务商选择 + Key 管理
// ============================================================
import { readFile, writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { z } from 'zod'

export interface ProviderConfig {
  name: string
  baseURL: string
  apiKey: string
  model: string
}

export interface AppConfig {
  provider: string
  providers: Record<string, ProviderConfig>
  lastUsed: number
}

// ═══ zod schema：启动时校验 config.json，错误立刻报清楚 ═══
// 之前 config.json 损坏/字段缺失 → JSON.parse 成功但后续用 config.providers[x].apiKey
// 时报模糊的 "Cannot read property"。现在 safeParse → 字段级错误信息。
const ProviderConfigSchema = z.object({
  name: z.string().min(1, '服务商名称(name)不能为空'),
  baseURL: z.string().url('baseURL 必须是合法 URL'),
  apiKey: z.string().min(1, 'apiKey 不能为空'),
  model: z.string().min(1, 'model 不能为空'),
}).passthrough()  // 兼容未来新增字段，不报"多余字段"

const AppConfigSchema = z.object({
  provider: z.string().default(''),                    // 空串 = 未选择服务商
  providers: z.record(z.string(), ProviderConfigSchema).default({}),
  lastUsed: z.number().int().nonnegative().default(0),
}).passthrough()

/** 配置校验失败时抛出，message 已格式化为人类可读 */
export class ConfigValidationError extends Error {
  constructor(public readonly issues: { path: string; message: string }[]) {
    const lines = issues.map(i => `  • ${i.path || '(root)'}: ${i.message}`).join('\n')
    super(`配置文件校验失败 (${CONFIG_FILE}):\n${lines}\n\n请用 /config 命令重新设置，或手动修正以上字段。`)
    this.name = 'ConfigValidationError'
  }
}

/**
 * 校验配置对象，失败抛 ConfigValidationError（含字段级错误）。
 * 成功返回 zod 规范化后的对象（填入 default 值）。
 */
export function validateConfig(raw: unknown): AppConfig {
  const result = AppConfigSchema.safeParse(raw)
  if (result.success) return result.data as AppConfig
  const issues = result.error.issues.map(i => ({
    path: i.path.join('.'),
    message: i.message,
  }))
  throw new ConfigValidationError(issues)
}

const CONFIG_DIR = join(homedir(), '.forgemeteor')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

/** 预置服务商 */
export const BUILTIN_PROVIDERS: Record<string, Omit<ProviderConfig, 'apiKey'>> = {
  anthropic: {
    name: 'Anthropic (Claude)',
    baseURL: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-6',
  },
  deepseek: {
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com',
    model: 'deepseek-v4-pro',
  },
  openai: {
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-4o',
  },
  moonshot: {
    name: '月之暗面 (Kimi)',
    baseURL: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-128k',
  },
  zhipu: {
    name: '智谱 (GLM)',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4',
  },
  qwen: {
    name: '通义千问',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-max',
  },
}

/** 各服务商可选模型列表（用于 /model 切换） */
export const PROVIDER_MODELS: Record<string, string[]> = {
  deepseek: ['deepseek-v4-pro', 'deepseek-v4-flash'],
  anthropic: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-6'],
  openai: ['gpt-4o', 'gpt-4o-mini', 'o1', 'o1-mini'],
  moonshot: ['moonshot-v1-128k', 'moonshot-v1-32k', 'moonshot-v1-8k'],
  zhipu: ['glm-4', 'glm-4-air', 'glm-4-flash'],
  qwen: ['qwen-max', 'qwen-plus', 'qwen-turbo'],
}

/** 加载配置。文件缺失返回默认空配置；文件存在则严格校验，损坏抛 ConfigValidationError。 */
export async function loadConfig(): Promise<AppConfig> {
  if (!existsSync(CONFIG_FILE)) {
    return { provider: '', providers: {}, lastUsed: 0 }
  }
  // 文件存在 → 解析 + 校验。JSON 语法错误或字段不合规都抛清晰错误。
  const raw = await readFile(CONFIG_FILE, 'utf-8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e: any) {
    throw new ConfigValidationError([
      { path: '(root)', message: `JSON 语法错误: ${e?.message || String(e)}` },
    ])
  }
  return validateConfig(parsed)
}

/**
 * 启动时校验配置：失败则打印清晰错误并退出进程（避免带着坏配置进入 TUI 后白屏）。
 * 在 bin/fm.ts 的 main() 最早期调用。
 */
export async function validateConfigAtStartup(): Promise<void> {
  try {
    await loadConfig()
  } catch (e) {
    if (e instanceof ConfigValidationError) {
      process.stderr.write(`\n${e.message}\n\n`)
    } else {
      process.stderr.write(`\n配置加载失败: ${e instanceof Error ? e.message : String(e)}\n\n`)
    }
    process.exit(1)
  }
}

/** 保存配置 */
export async function saveConfig(config: AppConfig): Promise<void> {
  if (!existsSync(CONFIG_DIR)) {
    await mkdir(CONFIG_DIR, { recursive: true })
  }
  config.lastUsed = Date.now()
  await writeFile(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8')
}

/** 获取当前活跃的 Provider 配置 */
export async function getActiveProvider(): Promise<ProviderConfig | null> {
  const config = await loadConfig()
  if (!config.provider) return null
  return config.providers[config.provider] ?? null
}

/** 设置 API Key 和模型 */
export async function setProviderKey(
  providerId: string,
  apiKey: string,
  model?: string,
): Promise<void> {
  const config = await loadConfig()
  const builtin = BUILTIN_PROVIDERS[providerId]
  if (!builtin) throw new Error(`未知服务商: ${providerId}`)

  config.provider = providerId
  config.providers[providerId] = {
    ...builtin,
    apiKey,
    model: model || builtin.model,
  }
  await saveConfig(config)
}
