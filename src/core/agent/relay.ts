// ============================================================
// 接力管理器 — CC-style 自动上下文压缩 + 无缝交接
// ============================================================
// 这是 ForgeMeteor 最"高级"的特性之一，抄自 Claude Code。
//
// 问题: AI 对话越来越长，上下文窗口（1M tokens）虽然大但不是无限的。
//       当上下文接近满时，AI 会"健忘"——注意力被分散到太多旧消息上。
//
// 方案: 两阶段上下文管理
//   阶段1 — 压缩 (35% 阈值): 把旧消息压缩成摘要，保留最近30条
//   阶段2 — 接力 (45% 阈值): 让当前 AI 写一份"9段结构化摘要"，
//           然后"交接"给一个新 AI 实例继续。用户完全无感。
//
// 为什么叫"接力"？
//   就像接力赛跑: 当前 AI 跑到 45% 就把"接力棒"(HandoffPackage)
//   交给下一个 AI，下一个 AI 从停下的地方继续跑。
// ============================================================
import type { Message, Plan, MemoryDocument, HandoffPackage, MemorySearchResult } from '../types.js'
import { CONTEXT_CONFIG, API_CONFIG } from '../config.js'
import { retrieveRelevantMemories } from './memory.js'

/**
 * 压缩对话历史 — 阶段1: 精简上下文
 *
 * 策略（和 CC 一样）:
 *   1. 保留所有 system 消息（它们是最重要的"规则"）
 *   2. 保留最近 30 条 user/assistant 消息（最近的对话最重要）
 *   3. 较早的消息 → 每条截取前 150 字符做成摘要
 *   4. 长消息截断到 2000 字符
 *   5. 确保总字符数不超过 maxTokens（默认40000 ≈ 16000 tokens）
 *   6. 超了就从前面删（保留 system 和最新的）
 *
 * @param messages  原始消息列表
 * @param maxTokens 压缩后最大 token 数（默认40000）
 * @returns 压缩后的消息数组
 */
export function compressMessages(
  messages: Message[],
  maxTokens: number = 40000,
): { role: string; content: string }[] {
  const compressed: { role: string; content: string }[] = []

  // 1. 始终保留 system 消息（截断到500字符，保留核心规则）
  for (const m of messages) {
    if (m.role === 'system') {
      compressed.push({ role: m.role, content: m.content.slice(0, 500) })
    }
  }

  // 2. 分离 user/assistant 消息
  const conversationMsgs = messages.filter(
    m => m.role === 'user' || m.role === 'assistant',
  )
  const recent = conversationMsgs.slice(-30)       // 最近30条 → 完整保留
  const older = conversationMsgs.slice(0, -30)     // 更早的 → 压缩

  // 3. 较早消息 → 批量做成摘要
  if (older.length > 0) {
    const olderSummary = older
      .filter(m => m.content.length > 20)          // 跳过太短的消息
      .map(m => `[${m.role === 'user' ? '用户' : 'AI'}]: ${m.content.slice(0, 150)}`)  // 每条截150字符
      .join('\n')

    if (olderSummary) {
      compressed.push({
        role: 'user',
        content: `[以下为较早对话的摘要]\n${olderSummary.slice(0, 2000)}`,  // 摘要总计不超过2000字符
      })
    }
  }

  // 4. 加入最近的消息（长消息截断）
  for (const m of recent) {
    let content = m.content
    if (content.length > 2000) {
      content = content.slice(0, 2000) + '...(已截断)'
    }
    compressed.push({ role: m.role, content })
  }

  // 5. 确保不超过 maxTokens
  let totalChars = compressed.reduce((s, m) => s + m.content.length, 0)
  while (totalChars > maxTokens && compressed.length > 5) {
    // 从 index=1 开始删（保留 index=0，通常是 system 消息）
    const removed = compressed.splice(1, 1)[0]
    totalChars -= removed.content.length
  }

  return compressed
}

/**
 * 创建接力包 — 阶段2: 用当前 AI 生成结构化摘要
 *
 * 这是接力流程的核心。当前 AI 收到一个特殊的 prompt，
 * 要求它输出 <analysis> 草稿块 + <summary> 结构化块。
 *
 * <summary> 必须包含 9 段（抄 CC 的 9 段结构）:
 *   1. 主要请求和意图
 *   2. 关键技术概念
 *   3. 文件和代码段
 *   4. 错误和修复
 *   5. 问题解决
 *   6. 所有用户消息
 *   7. 待完成任务
 *   8. 当前工作
 *   9. 可选的下一步
 *
 * 然后构建一个 systemPrompt: "This session is being continued..."
 * → 新 AI 实例读了这个就知道前面发生了什么，无缝继续。
 */
export async function createHandoffPackage(
  api: { chat: (p: any) => Promise<{ text: string }> },
  messages: Message[],
  plan: Plan | null,
  memoryDoc: MemoryDocument,
  inFlightToolCall?: HandoffPackage['inFlightToolCall'],
): Promise<HandoffPackage> {
  // 1. 先压缩对话
  const compressedMessages = compressMessages(messages)

  // 2. 搜索相关记忆 — 多路召回（不只是最后一条用户消息）
  //    召回策略：当前工作 + 未完成计划 + 最后用户消息
  //    这样新实例能拿到最相关的记忆，而不是只基于最后一句
  const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')
  const unfinishedStepsText = plan?.steps
    .filter(s => s.status !== 'done')
    .map(s => s.description)
    .join(' ') || ''
  const lastAssistantMsg = [...messages].reverse().find(m => m.role === 'assistant')
  const currentWorkText = lastAssistantMsg?.content.slice(-500) || ''

  // 多路召回，去重后合并
  const recallQueries = [
    lastUserMsg?.content || '',
    unfinishedStepsText,
    currentWorkText,
  ].filter(s => s.trim().length > 5)

  const relevantMemories: MemorySearchResult[] = []
  const seenChunkIds = new Set<string>()
  for (const q of recallQueries) {
    const hits = await retrieveRelevantMemories(q, 3)
    for (const h of hits) {
      if (!seenChunkIds.has(h.chunk.id)) {
        seenChunkIds.add(h.chunk.id)
        relevantMemories.push(h)
      }
    }
  }
  // 按相关度排序，取 top 8
  relevantMemories.sort((a, b) => b.score - a.score)
  relevantMemories.splice(8)

  // 3. 构建历史文本
  const historyText = compressedMessages
    .map(m => `[${m.role.toUpperCase()}]: ${m.content.slice(0, 500)}`)
    .join('\n')

  // 未完成的计划步骤
  const unfinishedSteps = plan?.steps
    .filter(s => s.status !== 'done')
    .map(s => s.description)
    .join('、') || '无'

  // 4. 构建接力 prompt — CC-style 9段摘要模板
  const compactPrompt = `CRITICAL: 只输出文本，不要调用工具。

你的任务是创建一个详细的对话摘要，注意用户的明确请求和之前的操作。
摘要需要彻底捕捉技术细节、代码模式、架构决策，确保不丢失上下文。

在输出最终摘要前，先写 <analysis> 块组织思路：
1. 按时间顺序分析每条消息
2. 识别用户请求、你的方法、关键决策、代码细节
3. 特别关注用户反馈（尤其是纠正你的地方）

然后输出 <summary> 块，包含以下 9 段：

1. 主要请求和意图
2. 关键技术概念
3. 文件和代码段（包含完整路径、改动摘要、关键代码片段）
4. 错误和修复（包含用户纠正）
5. 问题解决（已解决 + 进行中）
6. 所有用户消息（非工具结果的）
7. 待完成任务
8. 当前工作（中断前正在做什么，包含文件和代码）
9. 可选的下一步（直接引用最近的对话作为依据）

## 对话历史
${historyText.slice(0, 6000)}

## 未完成的计划步骤
${unfinishedSteps}

## 项目记忆
- 目标：${memoryDoc.projectGoal || '未设定'}
- 警告：${(memoryDoc.userWarnings || []).join('；') || '无'}
- 技术栈：${memoryDoc.techStack || '未设定'}
- 偏好：${memoryDoc.preferences || '无'}
- 规范：${(memoryDoc.conventions || []).join('；') || '无'}

## 相关记忆
${relevantMemories.map(m => `- ${m.chunk.content}`).join('\n') || '无'}

提醒: 不要调用工具。只输出 <analysis> 块和 <summary> 块。`

  // 5. 调用 AI 生成摘要（不带工具）
  const resp = await api.chat({
    model: API_CONFIG.model,
    system: `你是一个 AI 任务交接助手。你的摘要将用于新 AI 实例无缝继续工作。

## 质量标准
- 技术细节必须准确：文件路径、函数名、行号不能错
- 错误和修复要记录原因，不只是"修了XX"
- 用户反馈要高亮 — 这是最重要的上下文
- 未完成的任务要说清楚卡在哪里，不只是"未完成"
- 代码片段要精简但完整 — 给新 AI 足够上下文理解改动`,
    messages: [{ role: 'user', content: compactPrompt }],
    max_tokens: 4096,
  })

  const rawText = resp.text

  // 6. 清洗: 去掉 <analysis> 草稿，只保留 <summary> 块
  let formattedSummary = rawText
    .replace(/<analysis>[\s\S]*?<\/analysis>/g, '')     // 删除草稿块
    .replace(/<summary>([\s\S]*?)<\/summary>/g, (_, s) => `${s.trim()}`)  // 提取 summary
    .trim()

  // 模型没输出 XML 标签 → 直接用原文
  if (!formattedSummary) formattedSummary = rawText

  // 7. 取第一行作为简短摘要（显示在 UI 中）
  const firstLine = formattedSummary.split('\n').filter(l => l.trim())[0] || ''
  const conversationSummary = firstLine.length > 20
    ? firstLine.slice(0, 200)
    : '对话交接: ' + formattedSummary.slice(0, 200)

  // 8. 记录计划执行进度
  const planProgress = plan
    ? {
        total: plan.steps.length,
        done: plan.steps.filter(s => s.status === 'done').length,
        doing: plan.steps.find(s => s.status === 'doing')?.description || null,
        pending: plan.steps.filter(s => s.status === 'pending').map(s => s.description),
      }
    : undefined

  // 9. 构建接力系统提示词 — CC 风格
  // 告诉新 AI: "你是在接手上一个 AI 的工作，直接继续，不要问问题"
  // 如果有 in-flight 工具调用，明确告知中断点
  const inFlightNote = inFlightToolCall
    ? `\n\n## ⚠️ 上次中断点\n上一个实例在执行工具 \`${inFlightToolCall.name}\` 时被中断（状态: ${inFlightToolCall.status}）。
${inFlightToolCall.partialResult ? `部分结果: ${inFlightToolCall.partialResult.slice(0, 200)}\n` : ''}请判断:
1. 该工具调用是否需要重试（如果文件已写入一半，可能需要先检查文件状态）
2. 是否需要回滚（文件历史快照已自动保存，可继续从干净状态开始）
3. 然后继续未完成的任务`
    : ''

  const systemPrompt = `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.

${formattedSummary}${inFlightNote}

## 📋 记忆文档（项目长期知识，必须遵守）
- 项目目标：${memoryDoc.projectGoal || '未设定'}
- 用户警告：${(memoryDoc.userWarnings || []).length > 0 ? memoryDoc.userWarnings.join('；') : '无'}
- 技术栈：${memoryDoc.techStack || '未设定'}
- 代码规范：${(memoryDoc.conventions || []).length > 0 ? memoryDoc.conventions.join('；') : '无'}
- 用户偏好：${memoryDoc.preferences || '无'}
- 避免再犯：${(memoryDoc.pastMistakes || []).length > 0 ? memoryDoc.pastMistakes.join('；') : '无'}

## 📝 未完成计划（接力后继续执行）
${planProgress ? `进度: ${planProgress.done}/${planProgress.total}${planProgress.doing ? `，当前进行: ${planProgress.doing}` : ''}${planProgress.pending.length > 0 ? `\n待做:\n${planProgress.pending.map(s => `- ${s}`).join('\n')}` : ''}` : '无计划'}

## 🧠 相关记忆（从过往对话召回，与当前任务最相关）
${relevantMemories.length > 0 ? relevantMemories.map(m => `- ${m.chunk.content} (相关度: ${Math.round(m.score * 100)}%)`).join('\n') : '无'}

Continue the conversation from where it left off without asking the user any further questions. Resume directly — do not acknowledge the summary, do not recap what was happening, do not preface with "I'll continue" or similar. Pick up the last task as if the break never happened. 优先继续未完成的计划步骤。`

  return {
    systemPrompt,              // 给新 AI 的完整说明书
    conversationSummary,        // 简短摘要（UI 显示用）
    compressedMessages,         // 压缩后的消息列表
    unfinishedPlan: plan
      ? { ...plan, steps: plan.steps.filter(s => s.status !== 'done') }
      : null,
    planProgress,               // 计划执行进度
    memoryDoc,                  // 当前记忆文档（交接给新 AI）
    relevantMemories,           // 相关记忆
    relayedAt: Date.now(),      // 接力时间
    tokenCount: compressedMessages.reduce((s, m) => s + m.content.length, 0),
    inFlightToolCall: inFlightToolCall || null,  // 中断的工具调用
  }
}

/**
 * 检查是否需要接力
 *
 * 阈值由调用方传入（统一行动点 contextActionThreshold），不再从 config 读 relayThreshold。
 * 旧设计: 35% 本地切片压 + 60% 接力再压 → 链式破坏接力包质量。
 * 新设计: microcompact 兜底 + 70% 统一行动点 + 模式路由（chat=compact / code=relay 互斥）。
 * 详见 core/config.ts 注释和 docs/JAM_HOUSE_DESIGN.md。
 */
export function shouldRelay(contextUsage: number, threshold?: number): boolean {
  return contextUsage >= (threshold ?? CONTEXT_CONFIG.contextActionThreshold)
}

/**
 * 计算新实例的初始上下文使用率
 * 粗估: (prompt + memory + plan + compressed messages) / windowTokens
 */
export function estimateInitialContext(handoff: HandoffPackage): number {
  const promptTokens = handoff.systemPrompt.length
  const memoryTokens = JSON.stringify(handoff.memoryDoc).length
  const planTokens = JSON.stringify(handoff.unfinishedPlan).length
  const msgTokens = handoff.compressedMessages.reduce((s, m) => s + m.content.length, 0)
  const usedTokens = promptTokens + memoryTokens + planTokens + msgTokens
  return Math.round((usedTokens / CONTEXT_CONFIG.windowTokens) * 100)
}

/**
 * 执行接力 — 用 HandoffPackage 构建新的消息列表
 *
 * 新的消息列表包含:
 *   1. 接力系统提示词（给新 AI 的上下文说明）
 *   2. 交接通知（UI 分隔线）
 *   3. 压缩后的消息
 *   4. 未完成计划提醒
 *   5. 相关记忆
 */
export function autoRelay(
  handoff: HandoffPackage,
): { role: string; content: string }[] {
  const newMessages: { role: string; content: string }[] = []

  // 1. 接力系统提示词 — 最重要的部分
  newMessages.push({
    role: 'system',
    content: handoff.systemPrompt,
  })

  // 2. 交接通知 — 在 UI 中显示分隔线
  newMessages.push({
    role: 'user',
    content: `[上下文接力完成] 对话摘要: ${handoff.conversationSummary}`,
  })

  // 3. 压缩后的消息
  newMessages.push(...handoff.compressedMessages)

  // 4. 未完成计划提醒（已在 systemPrompt 中详细列出，这里只做轻量提醒）
  if (handoff.unfinishedPlan && handoff.unfinishedPlan.steps.length > 0) {
    newMessages.push({
      role: 'user',
      content: `[继续执行未完成计划]: ${handoff.unfinishedPlan.steps.map(s => s.description).join(' → ')}`,
    })
  }

  // 5. 相关记忆已在 systemPrompt 中注入，不再重复

  return newMessages
}

/**
 * 获取上下文统计 — 显示用
 */
export function getContextStats(messages: Message[]): {
  totalChars: number
  estimatedTokens: number
  messageCount: number
  percentUsed: number
} {
  const totalChars = messages.reduce((s, m) => s + m.content.length, 0)
  const estimatedTokens = Math.round(totalChars / 3)
  const messageCount = messages.length
  const percentUsed = Math.round((estimatedTokens / CONTEXT_CONFIG.windowTokens) * 100)
  return { totalChars, estimatedTokens, messageCount, percentUsed }
}
