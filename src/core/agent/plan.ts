// ============================================================
// 计划子 Agent
// 职责：
//   1. 判断用户请求是否需要列计划（中等复杂以上才列）
//   2. 生成结构化的计划步骤
//   3. 用户可同意/补充/拒绝
//   4. 计划在 UI 真实展示，做完一条划掉一条
// ============================================================
import type { Plan, PlanStep } from '../types.js'
import { PLAN_CONFIG, API_CONFIG } from '../config.js'
import { triageTask } from './triage.js'

/**
 * 判断是否需要列计划
 * 只有 complex 级别的任务才出计划
 * explore/simple/trivial 都不需要
 */
export function shouldMakePlan(userMessage: string): boolean {
  const triage = triageTask(userMessage)
  return triage.recommendPlan
}

/**
 * 用 AI 生成计划
 */
export async function generatePlan(
  api: { chat: (p: any) => Promise<{ text: string }> },
  userMessage: string,
): Promise<Plan> {
  const prompt = `你是一个计划制定助手。根据用户的需求，列出清晰的执行步骤。

要求：
1. 每个步骤简洁明确（20字以内），用动词开头（如"分析"/"创建"/"实现"/"测试"/"部署"）
2. 步骤之间存在依赖关系的要按顺序排列
3. 如果有多个独立步骤可以标注"可并行"
4. 步骤数量控制在 ${PLAN_CONFIG.complexityThreshold}–8 个
5. 只输出 JSON，不要其他内容
6. 步骤应该是可验证的——每步做完能明确判断"完成"还是"未完成"
7. 第一步通常是"了解现有代码/项目结构"，最后一步通常是"验证并总结"

## 计划制定原则
- 拆得太大 → 步骤模糊无法执行。拆得太细 → 步骤太多浪费时间。每个步骤应该是"一个明确的动作 + 一个可验证的结果"
- 技术实现类需求：先探索→再设计→再实现→再验证
- Bug修复类需求：先复现→再定位→再修复→再验证
- 代码审查类需求：先扫描结构→再逐模块检查→再汇总

用户需求：${userMessage}

输出格式（严格 JSON）：
{
  "title": "计划标题",
  "steps": [
    "步骤1描述",
    "步骤2描述"
  ]
}`

  const resp = await api.chat({
    model: API_CONFIG.model,
    system: '你是一个计划制定助手。只输出JSON。',
    messages: [{ role: 'user', content: prompt }],
    max_tokens: 1024,
  })

  const text = resp.text
  const jsonStr = text.match(/\{[\s\S]*\}/)?.[0] || text

  try {
    const parsed = JSON.parse(jsonStr) as { title: string; steps: string[] }
    const steps: PlanStep[] = parsed.steps.map((desc, i) => ({
      id: `step-${i + 1}`,
      description: desc,
      status: 'pending' as const,
    }))

    return {
      id: `plan-${Date.now()}`,
      title: parsed.title,
      steps,
      createdAt: Date.now(),
    }
  } catch {
    // AI 返回非 JSON 时，手动构建
    return {
      id: `plan-${Date.now()}`,
      title: '执行计划',
      steps: [{ id: 'step-1', description: '分析需求', status: 'pending' }],
      createdAt: Date.now(),
    }
  }
}

/**
 * 标记步骤完成
 */
export function markStepDone(plan: Plan, stepId: string): Plan {
  return {
    ...plan,
    steps: plan.steps.map(s =>
      s.id === stepId ? { ...s, status: 'done' as const } : s,
    ),
  }
}

/**
 * 标记步骤进行中
 */
export function markStepDoing(plan: Plan, stepId: string): Plan {
  return {
    ...plan,
    steps: plan.steps.map(s =>
      s.id === stepId ? { ...s, status: 'doing' as const } : s,
    ),
  }
}

/**
 * 检查计划是否全部完成
 */
export function isPlanComplete(plan: Plan): boolean {
  return plan.steps.every(s => s.status === 'done')
}

// ════════════════════════════════════════════════════════════
// 计划自我修正 — replan
// ════════════════════════════════════════════════════════════
// 当任务执行失败或陷入循环时，重新规划。
// 关键改进: replan 时融入失败原因 + episodic 教训，避免重复错误。
//
// 与 generatePlan 的区别:
//   generatePlan: 从零开始，只有用户需求
//   replanPlan: 基于已有计划 + 失败信息 + 历史教训，调整剩余步骤
// ════════════════════════════════════════════════════════════

export interface ReplanContext {
  /** 原计划 */
  originalPlan: Plan
  /** 失败原因（为什么需要 replan） */
  failureReason: string
  /** 失败的步骤 ID */
  failedStepId?: string
  /** 已完成的步骤（这些不动） */
  completedSteps: string[]
  /** 历史教训（来自 episodic 记忆） */
  lessons?: string[]
  /** 用户原始需求 */
  userRequest: string
}

/**
 * 重新规划 — 带失败原因和历史教训
 *
 * 调用时机:
 *   - 反循环检测器触发（同一操作重复3次）
 *   - 工具连续失败
 *   - AI 自己判断当前方案走不通
 */
export async function replanPlan(
  api: { chat: (p: any) => Promise<{ text: string }> },
  ctx: ReplanContext,
): Promise<Plan> {
  const { originalPlan, failureReason, failedStepId, completedSteps, lessons = [], userRequest } = ctx

  // 构建当前进度文本
  const progressText = originalPlan.steps.map(s => {
    const status = s.status === 'done' ? '✅已完成' : s.status === 'doing' ? '🔄进行中' : '⏳待做'
    const failed = s.id === failedStepId ? ' ❌失败' : ''
    return `- [${s.id}] ${status}${failed}: ${s.description}`
  }).join('\n')

  const lessonsText = lessons.length > 0
    ? `\n## 历史教训（必须避免重蹈覆辙）\n${lessons.map(l => `- ${l}`).join('\n')}`
    : ''

  const prompt = `你在重新规划一个失败的任务。原计划走不通了，需要调整。

## 用户原始需求
${userRequest}

## 原计划执行情况
${progressText}

## 失败原因
${failureReason}
${lessonsText}

## 重新规划要求
1. 保留已完成的步骤（不要重复做）
2. 针对失败原因调整方案 — 如果是方法不对，换方法；如果是步骤顺序错，调整顺序
3. 历史教训必须避免 — 如果教训说"不要用 X"，新计划里不能出现 X
4. 新步骤要具体可执行，避免重蹈覆辙
5. 只输出 JSON，不要其他内容

输出格式（严格 JSON）：
{
  "title": "调整后的计划",
  "steps": [
    "新步骤1（基于失败原因调整）",
    "新步骤2",
    "新步骤3"
  ]
}`

  const resp = await api.chat({
    model: API_CONFIG.model,
    system: '你是计划调整助手。基于失败原因和历史教训重新规划。只输出JSON。',
    messages: [{ role: 'user', content: prompt }],
    max_tokens: 1024,
  })

  const text = resp.text
  const jsonStr = text.match(/\{[\s\S]*\}/)?.[0] || text

  try {
    const parsed = JSON.parse(jsonStr) as { title: string; steps: string[] }
    const steps: PlanStep[] = parsed.steps.map((desc, i) => ({
      id: `step-${i + 1}`,
      description: desc,
      status: 'pending' as const,
    }))

    return {
      id: `plan-replan-${Date.now()}`,
      title: parsed.title || '调整后的计划',
      steps,
      createdAt: Date.now(),
    }
  } catch {
    // AI 返回非 JSON → 简单回退: 删除失败步骤，加一个"换方法"步骤
    const remainingSteps = originalPlan.steps
      .filter(s => s.status !== 'done' && s.id !== failedStepId)
      .map(s => ({ ...s, status: 'pending' as const }))

    remainingSteps.unshift({
      id: `step-replan-${Date.now()}`,
      description: `换方法重试（原因: ${failureReason.slice(0, 30)}）`,
      status: 'pending' as const,
    })

    return {
      id: `plan-replan-${Date.now()}`,
      title: `${originalPlan.title}（已调整）`,
      steps: remainingSteps,
      createdAt: Date.now(),
    }
  }
}

/**
 * 从 episodic 记忆提取相关教训
 * @param episodes 相似的历史任务
 * @returns 教训列表
 */
export function extractLessonsFromEpisodes(
  episodes: Array<{ episode: { lessons: string[]; outcome: string } }>,
): string[] {
  const lessons: string[] = []
  for (const m of episodes) {
    // 失败的任务的教训最有价值
    if (m.episode.outcome !== 'success') {
      lessons.push(...m.episode.lessons)
    }
  }
  // 去重
  return [...new Set(lessons)].slice(0, 5)
}
