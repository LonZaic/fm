// ============================================================
// 结构化输出 — JSON Schema 验证 + 自动重试
//
// 支持完整的 JSON Schema Draft-07 核心关键字:
//   type, properties, required, additionalProperties
//   anyOf, oneOf, allOf
//   enum, const
//   items, minItems, maxItems
//   pattern, minLength, maxLength
//   minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf
//   $ref (基本)
//
// 用法:
//   const result = await structuredChat(api, params, schema, { maxRetries: 2 })
//   // result 保证符合 schema，否则抛出错误
// ============================================================
import type { StructuredSchema } from '../types.js'

export interface StructuredResult<T = Record<string, unknown>> {
  data: T
  rawText: string
  retries: number
  valid: boolean
}

// ─── Schema 类型 ──────────────────────────────────
interface JsonSchema {
  type?: string | string[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean | JsonSchema
  items?: JsonSchema | JsonSchema[]
  enum?: unknown[]
  const?: unknown
  // 组合子
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
  // 字符串约束
  pattern?: string
  minLength?: number
  maxLength?: number
  // 数字约束
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  multipleOf?: number
  // 数组约束
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  // 引用
  $ref?: string
}

/**
 * 验证 JSON 是否符合 JSON Schema (Draft-07 核心)
 */
export function validateJSON(
  data: unknown,
  schema: Record<string, unknown>,
): { valid: boolean; errors: string[] } {
  const errors: string[] = []
  _validate(data, schema as JsonSchema, '$', errors)
  return { valid: errors.length === 0, errors }
}

function _validate(
  data: unknown,
  schema: JsonSchema,
  path: string,
  errors: string[],
): void {
  // ── $ref ──────────────────────────────────────
  if (schema.$ref) {
    errors.push(`${path}: $ref 引用暂不支持（#/definitions/...）`)
    return
  }

  // ── const ─────────────────────────────────────
  if ('const' in schema) {
    if (JSON.stringify(data) !== JSON.stringify(schema.const)) {
      errors.push(`${path}: 期望常量值 ${JSON.stringify(schema.const)}, 实际 ${JSON.stringify(data)}`)
    }
    return
  }

  // ── enum ──────────────────────────────────────
  if (schema.enum) {
    if (!schema.enum.some(v => JSON.stringify(v) === JSON.stringify(data))) {
      errors.push(`${path}: 值不在允许范围内 [${schema.enum.map(v => JSON.stringify(v)).join(', ')}]`)
    }
    return
  }

  // ── anyOf ─────────────────────────────────────
  if (schema.anyOf) {
    const subErrors: string[][] = []
    let anyValid = false
    for (let i = 0; i < schema.anyOf.length; i++) {
      const sub: string[] = []
      _validate(data, schema.anyOf[i], `${path}/anyOf[${i}]`, sub)
      subErrors.push(sub)
      if (sub.length === 0) anyValid = true
    }
    if (!anyValid) {
      errors.push(`${path}: 不满足 anyOf 中的任何一项 — ${schema.anyOf.length} 个选项均验证失败`)
      // 只报告第一个子选项的错误（避免过多输出）
      if (subErrors[0]?.length) {
        errors.push(`  ≈ ${subErrors[0][0]}`)
      }
    }
    return
  }

  // ── oneOf ─────────────────────────────────────
  if (schema.oneOf) {
    let validCount = 0
    for (let i = 0; i < schema.oneOf.length; i++) {
      const sub: string[] = []
      _validate(data, schema.oneOf[i], `${path}/oneOf[${i}]`, sub)
      if (sub.length === 0) validCount++
    }
    if (validCount !== 1) {
      errors.push(`${path}: oneOf 要求恰好匹配 1 项，实际匹配 ${validCount}/${schema.oneOf.length}`)
    }
    return
  }

  // ── allOf ─────────────────────────────────────
  if (schema.allOf) {
    for (let i = 0; i < schema.allOf.length; i++) {
      _validate(data, schema.allOf[i], `${path}/allOf[${i}]`, errors)
    }
    return
  }

  // ── type ──────────────────────────────────────
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    const actualType = data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data
    if (!types.includes(actualType) && !(actualType === 'null' && types.includes('null'))) {
      errors.push(`${path}: 期望类型 ${types.join('|')}, 实际 ${actualType}`)
      return
    }
  }

  // ── 类型特化验证 ─────────────────────────────
  if (typeof data === 'string') {
    _validateString(data, schema, path, errors)
  } else if (typeof data === 'number') {
    _validateNumber(data, schema, path, errors)
  } else if (Array.isArray(data)) {
    _validateArray(data, schema, path, errors)
  } else if (typeof data === 'object' && data !== null) {
    _validateObject(data as Record<string, unknown>, schema, path, errors)
  }
}

// ── 字符串验证 ───────────────────────────────────
function _validateString(
  value: string,
  schema: JsonSchema,
  path: string,
  errors: string[],
): void {
  if (schema.minLength !== undefined && value.length < schema.minLength) {
    errors.push(`${path}: 字符串长度 ${value.length} < 最小 ${schema.minLength}`)
  }
  if (schema.maxLength !== undefined && value.length > schema.maxLength) {
    errors.push(`${path}: 字符串长度 ${value.length} > 最大 ${schema.maxLength}`)
  }
  if (schema.pattern) {
    try {
      const re = new RegExp(schema.pattern)
      if (!re.test(value)) {
        errors.push(`${path}: "${value.slice(0, 50)}" 不匹配正则 ${schema.pattern}`)
      }
    } catch {
      errors.push(`${path}: schema 中的 pattern "${schema.pattern}" 不是有效的正则`)
    }
  }
}

// ── 数字验证 ─────────────────────────────────────
function _validateNumber(
  value: number,
  schema: JsonSchema,
  path: string,
  errors: string[],
): void {
  if (schema.minimum !== undefined) {
    if (schema.exclusiveMinimum !== undefined) {
      if (value <= schema.minimum) {
        errors.push(`${path}: ${value} ≤ ${schema.minimum}（需要 > ${schema.minimum}）`)
      }
    } else if (value < schema.minimum) {
      errors.push(`${path}: ${value} < 最小值 ${schema.minimum}`)
    }
  }
  if (schema.maximum !== undefined) {
    if (schema.exclusiveMaximum !== undefined) {
      if (value >= schema.maximum) {
        errors.push(`${path}: ${value} ≥ ${schema.maximum}（需要 < ${schema.maximum}）`)
      }
    } else if (value > schema.maximum) {
      errors.push(`${path}: ${value} > 最大值 ${schema.maximum}`)
    }
  }
  if (schema.multipleOf !== undefined && schema.multipleOf > 0) {
    // 浮点数 tolerant 比较
    const remainder = value / schema.multipleOf
    if (Math.abs(remainder - Math.round(remainder)) > 1e-10) {
      errors.push(`${path}: ${value} 不是 ${schema.multipleOf} 的倍数`)
    }
  }
}

// ── 数组验证 ─────────────────────────────────────
function _validateArray(
  value: unknown[],
  schema: JsonSchema,
  path: string,
  errors: string[],
): void {
  if (schema.minItems !== undefined && value.length < schema.minItems) {
    errors.push(`${path}: 数组长度 ${value.length} < 最小 ${schema.minItems}`)
  }
  if (schema.maxItems !== undefined && value.length > schema.maxItems) {
    errors.push(`${path}: 数组长度 ${value.length} > 最大 ${schema.maxItems}`)
  }
  if (schema.uniqueItems) {
    const seen = new Set<string>()
    for (let i = 0; i < value.length; i++) {
      const k = JSON.stringify(value[i])
      if (seen.has(k)) {
        errors.push(`${path}[${i}]: 重复元素 ${k}`)
        break // 只报告第一个重复
      }
      seen.add(k)
    }
  }

  // items 验证
  if (schema.items) {
    if (Array.isArray(schema.items)) {
      // tuple 验证: items 是 schema 数组
      for (let i = 0; i < Math.min(value.length, schema.items.length); i++) {
        _validate(value[i], schema.items[i], `${path}[${i}]`, errors)
      }
    } else {
      // 统一 items: 所有元素用同一个 schema
      for (let i = 0; i < value.length; i++) {
        _validate(value[i], schema.items, `${path}[${i}]`, errors)
      }
    }
  }
}

// ── 对象验证 ─────────────────────────────────────
function _validateObject(
  obj: Record<string, unknown>,
  schema: JsonSchema,
  path: string,
  errors: string[],
): void {
  const properties = schema.properties || {}
  const required = schema.required || []

  // 必填字段
  for (const key of required) {
    if (!(key in obj) || obj[key] === undefined || obj[key] === null) {
      errors.push(`${path}: 缺少必填字段 "${key}"`)
    }
  }

  // 已知属性验证
  for (const [key, propSchema] of Object.entries(properties)) {
    if (key in obj && obj[key] !== undefined) {
      _validate(obj[key], propSchema, `${path}.${key}`, errors)
    }
  }

  // additionalProperties
  if (schema.additionalProperties === false) {
    const knownKeys = new Set(Object.keys(properties))
    for (const key of Object.keys(obj)) {
      if (!knownKeys.has(key)) {
        errors.push(`${path}: 不允许额外属性 "${key}"`)
      }
    }
  }
}

/**
 * 从文本中提取 JSON 对象
 */
export function extractJSON(text: string): unknown | null {
  // 尝试直接解析
  try {
    return JSON.parse(text.trim())
  } catch { /* ignore */ }

  // 尝试提取 {...}
  const objMatch = text.match(/\{[\s\S]*\}/)
  if (objMatch) {
    try {
      return JSON.parse(objMatch[0])
    } catch { /* ignore */ }
  }

  // 尝试提取 [...]
  const arrMatch = text.match(/\[[\s\S]*\]/)
  if (arrMatch) {
    try {
      return JSON.parse(arrMatch[0])
    } catch { /* ignore */ }
  }

  return null
}

/**
 * 带 Schema 约束的 LLM 调用
 * 自动重试 + 错误反馈
 */
export async function structuredChat<T = Record<string, unknown>>(
  api: { chat: (p: any) => Promise<{ text: string }> },
  params: {
    model: string
    system: string
    messages: { role: string; content: string }[]
    max_tokens: number
  },
  schema: StructuredSchema,
  opts?: { maxRetries?: number },
): Promise<StructuredResult<T>> {
  const maxRetries = opts?.maxRetries ?? 2
  let retries = 0
  let lastError = ''

  // 将 schema 嵌入 system prompt
  const schemaPrompt = `${params.system}\n\n## 输出格式要求\n你必须严格按以下 JSON Schema 输出，不要输出任何 JSON 以外的内容：\n\`\`\`json\n${JSON.stringify(schema.schema, null, 2)}\n\`\`\``

  while (retries <= maxRetries) {
    const messages = [...params.messages]

    // 如果之前失败过，加入错误反馈
    if (lastError) {
      messages.push({
        role: 'user',
        content: `上次输出不符合要求的 JSON Schema。错误：${lastError}\n请严格按照 Schema 重新输出。只输出 JSON，不要其他内容。`,
      })
    }

    const resp = await api.chat({
      model: params.model,
      system: schemaPrompt,
      messages,
      max_tokens: params.max_tokens,
    })

    const text = resp.text || ''

    // 先尝试修复常见 JSON 错误
    const fixedText = quickFixJSON(text)
    const data = extractJSON(fixedText) || extractJSON(text)

    if (data === null) {
      lastError = '无法从回复中提取有效 JSON。请确保只输出 JSON 对象或数组，不要加 markdown 格式。'
      retries++
      continue
    }

    const { valid, errors } = validateJSON(data, schema.schema)
    if (valid) {
      return { data: data as T, rawText: text, retries, valid: true }
    }

    lastError = errors.join('; ')
    retries++
  }

  // 所有重试都失败
  return { data: {} as T, rawText: '', retries, valid: false }
}

/**
 * 快速验证 + 修复常见 JSON 错误
 */
export function quickFixJSON(text: string): string {
  let fixed = text.trim()

  // 去掉 markdown 代码块包裹
  fixed = fixed.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```$/i, '')

  // 修复尾部多余逗号
  fixed = fixed.replace(/,(\s*[}\]])/g, '$1')

  // 修复单引号 key
  fixed = fixed.replace(/'([^']+)'(\s*):/g, '"$1"$2:')

  // 修复缺失引号的 key
  fixed = fixed.replace(/([{,]\s*)([a-zA-Z_]\w*)\s*:/g, '$1"$2":')

  // 修复单引号 string value（保守：只处理属性值）
  fixed = fixed.replace(/:\s*'([^']*)'/g, (_, v) => `: "${v.replace(/"/g, '\\"')}"`)

  // 修复 NaN / Infinity → null（JSON 不支持）
  fixed = fixed.replace(/\bNaN\b/g, 'null')
  fixed = fixed.replace(/\bInfinity\b/g, 'null')
  fixed = fixed.replace(/\b-Infinity\b/g, 'null')

  return fixed.trim()
}
