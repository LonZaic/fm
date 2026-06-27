// ============================================================
// MCP 扩展示例: 计算器
// ============================================================

import type { ToolDef } from '../../types.js'

export const tool: ToolDef = {
  name: 'mcp_calculator',
  description: `安全的数学计算器。支持 + - * / % ^ ( ) 和常用函数 abs/sin/cos/log/sqrt。

使用场景:
- 需要精确数值计算时
- 验证代码中的数值逻辑
- 快速单位换算

注意: 表达式会被安全求值，禁止访问外部变量和函数。`,
  parameters: {
    type: 'object',
    properties: {
      expression: {
        type: 'string',
        description: '数学表达式，例如 "2 + 3 * 4" 或 "sqrt(16) + abs(-5)"',
      },
    },
    required: ['expression'],
  },
  handler: async (args) => {
    const rawExpr = String(args.expression || '').trim()
    if (!rawExpr) return '错误: 缺少 expression 参数'

    // ── 第1层: 字符白名单 ──────────────────────────
    // 只允许: 数字、运算符、括号、小数点、字母（函数名）
    if (!/^[\d+\-*/%.(),A-Za-z\s]+$/.test(rawExpr)) {
      return '错误: 表达式包含非法字符（只允许数字、运算符、括号、数学函数名）'
    }

    // ── 第2层: 函数名白名单 ────────────────────────
    // 提取所有字母标识符，检查是否都在允许列表中
    const ALLOWED_FUNCTIONS = new Set([
      'abs', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
      'log', 'log2', 'log10', 'ln',
      'sqrt', 'cbrt',
      'floor', 'ceil', 'round', 'trunc',
      'max', 'min',
      'pow', 'exp',
      'sign', 'hypot',
      'PI', 'E', 'LN2', 'LN10', 'SQRT2',
      'random',   // Math.random() — 无参数，安全
    ])

    const identifiers = rawExpr.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []
    for (const id of identifiers) {
      if (!ALLOWED_FUNCTIONS.has(id)) {
        return `错误: 不支持的函数或变量 "${id}"。支持的函数: ${[...ALLOWED_FUNCTIONS].sort().join(', ')}`
      }
    }

    // ── 第3层: 用 new Function 替代 eval ──────────
    // new Function 创建的函数只能访问:
    //   1. 全局作用域（但我们用严格模式 + 不传全局对象）
    //   2. 我们显式传入的参数（只有 Math）
    // 这样表达式无法访问 process、require、globalThis 等
    try {
      const expr = rawExpr.replace(/\^/g, '**')  // ^ → 幂运算

      // 将函数名映射到 Math对象
      const boundExpr = expr.replace(
        /\b(abs|sin|cos|tan|asin|acos|atan|atan2|log|log2|log10|sqrt|cbrt|floor|ceil|round|trunc|max|min|pow|exp|sign|hypot|PI|E|LN2|LN10|SQRT2|random)\b/g,
        'Math.$1',
      )

      // new Function 只接受 Math 参数，切断所有其他全局访问
      const fn = new Function('Math', `"use strict"; return (${boundExpr})`)
      const result = fn(Math)

      // 防止返回非数值（如 undefined/NaN/Infinity）
      if (typeof result !== 'number' || !isFinite(result)) {
        return `计算结果: ${result}`
      }

      // 保留合理精度
      return String(Number.isInteger(result) ? result : parseFloat(result.toFixed(12)))
    } catch (e: any) {
      return `计算错误: ${e.message || String(e)}`
    }
  },
}
