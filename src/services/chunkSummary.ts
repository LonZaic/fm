// ════════════════════════════════════════════════════════════
// services/chunkSummary.ts — 每轮 AI 完成后自动生成总结
// ════════════════════════════════════════════════════════════
// 在 agent 主循环结束后调用：
//   1. 收集本轮的 user message + AI 回复 + 工具调用
//   2. 调用 AI 生成结构化总结（编号 1-1, 1-2...）
//   3. 存入 pendingSummary，由 TUI 渲染 ChunkSummaryCard
//
// 总结内容：主要功能逻辑 + 外观样式 + 性能优化点
// 格式：JSON，便于解析
// ════════════════════════════════════════════════════════════
import { createClient } from '../core/api-client.js';
import { getActiveProvider } from '../core/config-store.js';
import { classifyChunk, setPendingSummary, type RoundSummary, type RoundSummaryItem } from './chunkStore.js';

// 全局轮次计数（进程内）
let currentRound = 0;

/** 获取当前轮次号 */
export function getCurrentRound(): number {
  return currentRound;
}

/** 自增轮次（新一轮开始时调用） */
export function incrementRound(): number {
  currentRound += 1;
  return currentRound;
}

export interface RoundContext {
  userMessage: string;
  assistantReply: string;
  toolCalls: string[];
}

const SUMMARY_SYSTEM = '你是代码总结助手，只输出 JSON，不要任何其他文字。';

function buildSummaryPrompt(ctx: RoundContext): string {
  return `分析本轮对话，提取出"值得复用"的功能逻辑、外观样式、性能优化点。

本轮用户请求：${ctx.userMessage.slice(0, 500)}
AI 回复摘要：${ctx.assistantReply.slice(0, 1000)}
工具调用：${ctx.toolCalls.join(', ').slice(0, 300)}

输出 JSON 数组，每项是一个值得复用的片段：
[
  {
    "name": "简短名称（如：主页输出框样式）",
    "description": "一句话描述它解决了什么",
    "keywords": ["关键词1", "关键词2"],
    "techStack": ["react", "ink"]
  }
]

要求：
- 只提取"确实值得复用"的，别凑数。没有就返回 []
- 名称用中文，简洁（4-12 字）
- 最多 5 项
- 只输出 JSON，不要任何其他文字`;
}

/**
 * 生成本轮总结
 * 调用 AI 分析本轮对话，提取可复用片段
 */
export async function generateRoundSummary(ctx: RoundContext): Promise<RoundSummary | null> {
  const round = currentRound;
  if (round === 0) return null;

  const provider = await getActiveProvider();
  if (!provider) return null;

  try {
    const client = await createClient();
    const reply = await client.chat({
      model: provider.model,
      system: SUMMARY_SYSTEM,
      messages: [{ role: 'user', content: buildSummaryPrompt(ctx) }],
      max_tokens: 800,
    });

    const text = reply.text || '';
    // 提取 JSON 数组（容错：可能包在 ```json 里）
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return null;

    const items = JSON.parse(jsonMatch[0]) as Array<{
      name: string;
      description: string;
      keywords?: string[];
      techStack?: string[];
    }>;

    if (!Array.isArray(items) || items.length === 0) return null;

    const summaryItems: RoundSummaryItem[] = items.slice(0, 5).map((item, idx) => ({
      id: `${round}-${idx + 1}`,
      name: item.name || `片段 ${idx + 1}`,
      description: item.description || '',
      category: classifyChunk(item.name, item.description),
      saved: false,
    }));

    const summary: RoundSummary = {
      round,
      items: summaryItems,
      createdAt: Date.now(),
    };

    setPendingSummary(summary);
    return summary;
  } catch {
    return null;
  }
}

const CHUNK_SYSTEM = '你是代码整理助手，输出可复用的代码片段。';

function buildSavePrompt(item: RoundSummaryItem, ctx: RoundContext): string {
  return `把这个功能整理成可复用的代码片段。

功能名称：${item.name}
描述：${item.description}
本轮上下文：
- 用户请求：${ctx.userMessage.slice(0, 300)}
- AI 回复：${ctx.assistantReply.slice(0, 800)}

要求：
- 包含必要的上下文（imports、类型定义）
- 用注释说明关键部分
- 移除业务特定细节，保留通用逻辑
- 直接输出代码，不要解释`;
}

/**
 * 把某个总结项整理成完整 chunk 入库
 * （用户输入 /chunk 1-1 时调用，AI 生成实际代码片段）
 */
export async function saveChunkFromSummary(
  round: number,
  itemId: string,
  ctx: RoundContext,
): Promise<{ ok: boolean; message: string }> {
  const { getPendingSummary, markSummaryItemSaved, addChunk } = await import('./chunkStore.js');
  const summary = getPendingSummary();
  if (!summary || summary.round !== round) {
    return { ok: false, message: `未找到第 ${round} 轮总结` };
  }

  const item = summary.items.find(i => i.id === itemId);
  if (!item) {
    return { ok: false, message: `未找到总结项 ${itemId}` };
  }

  const provider = await getActiveProvider();
  if (!provider) {
    return { ok: false, message: '未配置 API，无法生成代码片段' };
  }

  try {
    const client = await createClient();
    const reply = await client.chat({
      model: provider.model,
      system: CHUNK_SYSTEM,
      messages: [{ role: 'user', content: buildSavePrompt(item, ctx) }],
      max_tokens: 2000,
    });

    const code = reply.text || '';
    if (!code.trim()) {
      return { ok: false, message: 'AI 生成代码为空' };
    }

    addChunk({
      id: item.id,
      name: item.name,
      category: item.category,
      description: item.description,
      code,
      keywords: [item.name],
      techStack: [],
      fromRound: round,
    });

    markSummaryItemSaved(round, itemId);
    return { ok: true, message: `✓ 已入库：${item.id} ${item.name} [${item.category}]` };
  } catch (e: any) {
    return { ok: false, message: `入库失败: ${e?.message || e}` };
  }
}

/**
 * 从 agent messages 提取本轮上下文
 */
export function extractRoundContext(messages: Array<{ role: string; content: string }>): RoundContext {
  const msgs = messages || [];
  // 找最后一条 user message
  const lastUser = [...msgs].reverse().find(m => m.role === 'user');
  // 找最后一条 assistant message
  const lastAssistant = [...msgs].reverse().find(m => m.role === 'assistant');

  // 工具调用摘要（从 messages 里找 role=tool 的）
  const toolCalls = msgs
    .filter(m => m.role === 'tool')
    .slice(-5)
    .map(m => m.content.slice(0, 50));

  return {
    userMessage: lastUser?.content || '',
    assistantReply: lastAssistant?.content || '',
    toolCalls,
  };
}
