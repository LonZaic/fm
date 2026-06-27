// ============================================================
// 全局配置常量 — 控制 Agent 行为的"调参面板"
// ============================================================
// 这个文件是 ForgeMeteor 的"控制中心"。
// 所有影响 Agent 行为的阈值、限制、超时都在这里定义。
// 改这里的数值 = 改变 AI 的行为策略，不需要动逻辑代码。
// ============================================================

/**
 * API 配置 — 控制 LLM 调用参数
 *
 * 影响: 每次调用 AI 时的模型选择和 token 限制。
 * 环境变量 FORGEMETEOR_MODEL 和 FORGEMETEOR_MAX_TOKENS 可以覆盖默认值。
 */
export const API_CONFIG = {
  /** 模型名称 — 空字符串表示使用服务商默认模型 */
  model: process.env.FORGEMETEOR_MODEL || '',

  /** 每次 API 调用的最大输出 token 数 — 32768 足够生成很长的回复 */
  maxTokens: parseInt(process.env.FORGEMETEOR_MAX_TOKENS || '32768', 10),

  /** 用于 Anthropic SDK 的 API Key 环境变量名 */
  apiKeyEnv: 'ANTHROPIC_API_KEY',
}

/**
 * 多模型协作 — 不同阶段用不同模型，平衡成本与质量
 *
 * - explore:  探索阶段（读文件、glob、分析）→ 用便宜的 flash 模型
 * - code:     写代码阶段（file_write、replace_in_file）→ 用更强的 pro 模型
 * - chat:     闲聊/简单问答 → 用 flash 即可
 * - default:  默认（未明确分类时）→ 用 pro
 */
export const MULTI_MODEL_CONFIG = {
  explore: process.env.FM_MODEL_EXPLORE || 'deepseek-v4-flash',
  code:    process.env.FM_MODEL_CODE    || 'deepseek-v4-pro',
  chat:    process.env.FM_MODEL_CHAT    || 'deepseek-v4-flash',
  default: process.env.FM_MODEL_DEFAULT || 'deepseek-v4-pro',
}

/** 根据当前轮次的行为选择模型 */
export function pickModelForRound(
  baseModel: string,
  phase: 'explore' | 'code' | 'chat' | 'default',
): string {
  // 如果用户手动指定了模型（非空且非默认），尊重用户选择，不切换
  if (baseModel && !baseModel.includes('v4-pro') && !baseModel.includes('v4-flash')) {
    return baseModel
  }
  return MULTI_MODEL_CONFIG[phase] || MULTI_MODEL_CONFIG.default
}

/**
 * 同步 API_CONFIG.model 到运行时内存（供 /model 命令和启动时调用）。
 * Agent 读 API_CONFIG.model 决定模型，不更新它则 /model 只改 UI 不改实际调用。
 */
export function setRuntimeModel(model: string): void {
  API_CONFIG.model = model
}

/**
 * 上下文配置 — 控制上下文窗口的使用策略
 *
 * DeepSeek V4 的上下文窗口是 1,000,000 tokens (1M)。
 * 1M tokens 约等于 3-4 本《三体》的文字量。
 *
 * ── 模式判断（AI 语义判断 + 粘性，见 contextMode.ts）─────────
 *   - 每轮用户输入后判断: 关键词命中或调了写工具 → code 模式
 *   - code 模式有粘性: 一旦开启保持到对话结束（下次写代码不用重新判断）
 *   - 不调 AI 判断（省 token+无延迟），用关键词+工具行为信号
 *
 * ── 三道防线（共享阈值，压缩/接力不冲突）─────────────────
 *
 * 防线 1: microcompact（每轮，无 AI，不破缓存）
 *   清掉旧工具结果，保留最近 microCompactKeepRecent 条。多数情况能压住，到不了防线 2。
 *
 * 防线 2: 统一行动点 contextActionThreshold（共享，互斥）
 *   到 70%:
 *     - chat 模式 → compact（AI 摘要，同实例继续）
 *     - code 模式 → relay（压缩+开新实例）
 *   提前接力: 上下文在 [nearActionThreshold, contextActionThreshold) 时，
 *             若本轮切到 code 模式 → 立即 relay（趁早开新实例，避免写到一半被打断）
 *
 * 防线 3: 熔断 + 降级
 *   连续 contextActionMaxFailures 次失败 → 停止重试，microcompact 加倍清。
 *
 * 为什么不再用 35%/60% 双阈值？
 *   旧逻辑: 35% 触发本地切片压缩（破坏性，无 AI），60% 触发接力（基于被破坏的消息生成摘要）。
 *   两者区间重叠 + 链式破坏 → 接力包丢关键细节。新设计统一阈值 + 模式路由，互不干扰。
 */
export const CONTEXT_CONFIG = {
  /** 模型上下文窗口大小（token 数）— DeepSeek V4 = 1M tokens */
  windowTokens: 1_000_000,

  /**
   * 防线 1: microcompact 保留最近多少条工具结果
   * 每轮 API 调用前清掉超出此数的旧工具结果（不动对话文本）。
   * 8 条足够 AI 看到最近的工作上下文，又不至于让旧结果堆积。
   */
  microCompactKeepRecent: 8,

  /**
   * 防线 2: 统一行动阈值（百分比）— 压缩/接力共享
   * 上下文使用率达到此值时，根据当前模式走 compact 或 relay（互斥）。
   *   - chat 模式 → compact（AI 摘要，同实例继续）
   *   - code 模式 → relay（压缩+开新实例）
   * 模式由 AI 语义判断（关键词+工具行为），code 模式有粘性。
   */
  contextActionThreshold: 70,

  /**
   * 提前接力预警线（百分比）
   * 上下文在 [nearActionThreshold, contextActionThreshold) 区间时，
   * 若用户本轮切换到 code 模式（说要写代码）→ 立即提前接力。
   * 原因: 趁早开新实例有干净上下文，避免写到 70% 中途被打断。
   */
  nearActionThreshold: 60,

  /**
   * 防线 3: 熔断阈值 — 连续失败次数
   * compact 或 relay 连续失败达到此次数 → 停止重试，降级为加强 microcompact。
   */
  contextActionMaxFailures: 3,

  /**
   * 手动 /compact 触发的压缩阈值（百分比）
   * 用户显式输入 /compact 时无视模式，强制走 AI 摘要压缩路径。
   * 默认 80%：用户说"压缩是 80%"即指手动压缩的触发点。
   */
  compactThreshold: 80,

  /**
   * 接力时保留的最小上下文百分比 — 预留 25% 空间给新实例
   */
  relayReserve: 25,

  /**
   * Token 总预算 — 800,000 tokens (80万)
   * 这是单次任务的 token 预算上限。
   * 超过这个值后 AI 会被强制停止并要求总结。
   */
  totalBudget: 800_000,

  /**
   * Token 预算提醒阈值 — 75%
   * 当消耗了 80万 × 75% = 60万 tokens 时，
   * 系统会注入提醒消息，让 AI 优先完成核心任务。
   */
  budgetNudgeThreshold: 0.75,

  /**
   * Token 预算强制停止阈值 — 90%
   * 当消耗了 80万 × 90% = 72万 tokens 时，
   * 系统会强制 AI 停止调用工具，只输出最终总结。
   */
  budgetForceThreshold: 0.90,
}

/**
 * 任务模式 — 决定防线 2 走 compact 还是 relay
 *   - chat: 闲聊/问答/探索（轻量压缩即可，同实例继续）
 *   - code: 写代码/做项目（重，需新实例接管保技术细节）
 */
export type ContextMode = 'chat' | 'code'

/**
 * 计划配置 — 控制何时需要生成执行计划
 *
 * 不是所有任务都需要计划。
 * "你好" 不需要计划，"搭建一个全栈学习平台" 需要。
 * triage.ts 根据这些配置判断是否需要计划。
 */
export const PLAN_CONFIG = {
  /**
   * 复杂度阈值 — 任务步骤超过这个数才需要列计划
   * AI 预估的步骤数 > 3 → 出计划
   * AI 预估的步骤数 ≤ 3 → 直接做
   */
  complexityThreshold: 3,

  /**
   * 简单任务关键词 — 包含这些词的请求直接跳过计划
   * 这些是明确的"不需要计划"的信号。
   */
  simpleKeywords: ['你好', '帮助', '是什么', '解释', '怎么用', '?', '？'],
}

/** 记忆文档持久化路径 — 存在项目根目录下的 JSON 文件 */
// 记忆文件改为全局 — 跨目录/跨项目共享记忆（像 CC 的 ~/.claude/）
import { homedir } from 'os'
import { join } from 'path'
const GLOBAL_DIR = join(homedir(), '.forgemeteor')
export const MEMORY_FILE = join(GLOBAL_DIR, 'memory.json')
