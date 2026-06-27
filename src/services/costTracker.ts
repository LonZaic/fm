// ════════════════════════════════════════════════════════════
// services/costTracker.ts — 统一成本追踪
// ════════════════════════════════════════════════════════════
// 职责：
//   1. 维护各模型价格表（input/output/cache，单位：元/百万 token）
//   2. 按 usage 计算 turn 成本
//   3. 累加 session 成本 + ralph 成本
//   4. 暴露订阅接口，UI 实时显示
//
// 设计原则：
//   - 价格表集中管理，避免散落在多处
//   - 单位统一用 CNY（人民币元），与 DeepSeek 余额一致
//   - 支持 ralph 会话级成本核算（/ralph --max-cost 依赖）
// ════════════════════════════════════════════════════════════

/** 单次 API 调用的 token 用量（来自 API 响应 usage 字段） */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens?: number;  // 写缓存（通常 1.25x input 价）
  cacheReadTokens?: number;      // 读缓存（通常 0.1x input 价）
}

/** 模型价格表（单位：CNY 元 / 百万 token） */
export interface ModelPrice {
  input: number;
  output: number;
  cacheCreation: number;  // 写缓存单价
  cacheRead: number;      // 读缓存单价
}

// ─── 价格表（参考官方定价，单位：元/百万 token）──────────────
// 维护提示：模型调价时只改这里，全项目自动生效
const PRICE_TABLE: Record<string, ModelPrice> = {
  // Anthropic Claude
  'claude-sonnet-4-5': { input: 21, output: 105, cacheCreation: 26.25, cacheRead: 2.1 },
  'claude-sonnet-4': { input: 21, output: 105, cacheCreation: 26.25, cacheRead: 2.1 },
  'claude-opus-4-1': { input: 105, output: 525, cacheCreation: 131.25, cacheRead: 10.5 },
  'claude-opus-4': { input: 105, output: 525, cacheCreation: 131.25, cacheRead: 10.5 },
  'claude-haiku-4': { input: 5.25, output: 26.25, cacheCreation: 6.5625, cacheRead: 0.525 },
  'claude-3-7-sonnet': { input: 21, output: 105, cacheCreation: 26.25, cacheRead: 2.1 },
  'claude-3-5-sonnet': { input: 21, output: 105, cacheCreation: 26.25, cacheRead: 2.1 },
  'claude-3-5-haiku': { input: 5.25, output: 26.25, cacheCreation: 6.5625, cacheRead: 0.525 },

  // DeepSeek
  'deepseek-chat': { input: 1, output: 8, cacheCreation: 2, cacheRead: 0.1 },
  'deepseek-reasoner': { input: 4, output: 16, cacheCreation: 8, cacheRead: 0.4 },

  // OpenAI
  'gpt-4o': { input: 18, output: 72, cacheCreation: 18, cacheRead: 4.5 },
  'gpt-4o-mini': { input: 1.05, output: 4.2, cacheCreation: 1.05, cacheRead: 0.2625 },
  'gpt-4-turbo': { input: 70, output: 210, cacheCreation: 70, cacheRead: 35 },
  'gpt-5': { input: 70, output: 210, cacheCreation: 70, cacheRead: 35 },

  // 通义/智谱/月之暗面（按官方定价）
  'qwen-max': { input: 32, output: 96, cacheCreation: 32, cacheRead: 8 },
  'qwen-plus': { input: 0.8, output: 2, cacheCreation: 0.8, cacheRead: 0.2 },
  'glm-4': { input: 50, output: 50, cacheCreation: 50, cacheRead: 12.5 },
  'moonshot-v1-8k': { input: 12, output: 12, cacheCreation: 12, cacheRead: 3 },
};

/** 默认价格（未知模型用，按 Sonnet 价估） */
const DEFAULT_PRICE: ModelPrice = { input: 21, output: 105, cacheCreation: 26.25, cacheRead: 2.1 };

/** 获取模型价格（支持 alias 匹配） */
export function getModelPrice(model: string): ModelPrice {
  // 精确匹配
  if (PRICE_TABLE[model]) return PRICE_TABLE[model]!;
  // 模糊匹配（去掉日期后缀、version 等）
  const lower = model.toLowerCase();
  for (const key of Object.keys(PRICE_TABLE)) {
    if (lower.includes(key) || key.includes(lower)) {
      return PRICE_TABLE[key]!;
    }
  }
  // 常见前缀匹配
  if (lower.startsWith('claude-3')) {
    if (lower.includes('haiku')) return PRICE_TABLE['claude-3-5-haiku']!;
    return PRICE_TABLE['claude-3-5-sonnet']!;
  }
  if (lower.startsWith('claude-sonnet')) return PRICE_TABLE['claude-sonnet-4-5']!;
  if (lower.startsWith('claude-opus')) return PRICE_TABLE['claude-opus-4']!;
  if (lower.startsWith('claude-haiku')) return PRICE_TABLE['claude-haiku-4']!;
  if (lower.startsWith('deepseek')) return PRICE_TABLE['deepseek-chat']!;
  if (lower.startsWith('gpt-4o-mini')) return PRICE_TABLE['gpt-4o-mini']!;
  if (lower.startsWith('gpt-4o')) return PRICE_TABLE['gpt-4o']!;
  if (lower.startsWith('gpt-5')) return PRICE_TABLE['gpt-5']!;
  return DEFAULT_PRICE;
}

/** 计算单次调用的成本（单位：CNY 元） */
export function calculateTurnCost(model: string, usage: TokenUsage): number {
  const price = getModelPrice(model);
  const inCost = (usage.inputTokens / 1_000_000) * price.input;
  const outCost = (usage.outputTokens / 1_000_000) * price.output;
  const cacheCreateCost = ((usage.cacheCreationTokens ?? 0) / 1_000_000) * price.cacheCreation;
  const cacheReadCost = ((usage.cacheReadTokens ?? 0) / 1_000_000) * price.cacheRead;
  return inCost + outCost + cacheCreateCost + cacheReadCost;
}

// ─── Session 成本累加 + 订阅 ────────────────────────────────
export interface CostSummary {
  sessionCost: number;       // 本次会话累计
  turnCost: number;          // 最近一次
  turnCount: number;         // API 调用次数
  inputTokens: number;       // 累计输入 token
  outputTokens: number;      // 累计输出 token
  cacheReadTokens: number;   // 累计缓存读
  cacheCreationTokens: number; // 累计缓存写
  model: string;             // 当前模型
}

let summary: CostSummary = {
  sessionCost: 0,
  turnCost: 0,
  turnCount: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  model: '',
};

const listeners = new Set<(s: CostSummary) => void>();

function notify() {
  for (const l of listeners) l(summary);
}

/** 记录一次 API 调用，累加成本并通知订阅者 */
export function recordTurn(model: string, usage: TokenUsage): number {
  const turnCost = calculateTurnCost(model, usage);
  summary = {
    sessionCost: summary.sessionCost + turnCost,
    turnCost,
    turnCount: summary.turnCount + 1,
    inputTokens: summary.inputTokens + usage.inputTokens,
    outputTokens: summary.outputTokens + usage.outputTokens,
    cacheReadTokens: summary.cacheReadTokens + (usage.cacheReadTokens ?? 0),
    cacheCreationTokens: summary.cacheCreationTokens + (usage.cacheCreationTokens ?? 0),
    model,
  };
  notify();
  return turnCost;
}

/** 重置会话成本（/clear 时调用） */
export function resetCost(): void {
  summary = {
    sessionCost: 0,
    turnCost: 0,
    turnCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    model: summary.model,
  };
  notify();
}

/** 获取当前成本快照 */
export function getCostSummary(): CostSummary {
  return { ...summary };
}

/** 订阅成本变化（UI 用） */
export function subscribeCost(listener: (s: CostSummary) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ─── Ralph 会话成本挂钩 ─────────────────────────────────────
// 当 ralph 运行时，recordTurn 同时累加到 ralph session
let ralphAccumulator: { add: (cost: number) => void } | null = null;

/** 挂载 ralph 成本累加器（/ralph 启动时调用） */
export function attachRalphCostTracker(accumulator: { add: (cost: number) => void }): void {
  ralphAccumulator = accumulator;
}

/** 卸载 ralph 成本累加器（/ralph stop 时调用） */
export function detachRalphCostTracker(): void {
  ralphAccumulator = null;
}

// 在 recordTurn 末尾通知 ralph（通过包装）
const originalRecordTurn = recordTurn;
export function recordTurnWithRalph(model: string, usage: TokenUsage): number {
  const cost = originalRecordTurn(model, usage);
  if (ralphAccumulator) {
    ralphAccumulator.add(cost);
  }
  return cost;
}

// ─── 格式化 ─────────────────────────────────────────────────
/** 格式化成本为可读字符串 */
export function formatCost(cost: number): string {
  if (cost < 0.01) return `¥${cost.toFixed(4)}`;
  if (cost < 1) return `¥${cost.toFixed(3)}`;
  return `¥${cost.toFixed(2)}`;
}

/** 格式化 token 数为 k/M */
export function formatTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

/** 单行成本摘要（用于 StatusRow 显示） */
export function formatCostLine(s: CostSummary): string {
  const cacheRate = (s.inputTokens + s.cacheReadTokens) > 0
    ? (s.cacheReadTokens / (s.inputTokens + s.cacheReadTokens) * 100).toFixed(0)
    : '0';
  return `${formatCost(s.sessionCost)} · ${s.turnCount}轮 · in:${formatTokens(s.inputTokens)} out:${formatTokens(s.outputTokens)} cache:${cacheRate}%`;
}
