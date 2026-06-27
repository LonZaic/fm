// ════════════════════════════════════════════════════════════
// services/sessionTitle.ts — AI 自动总结对话标题
// ════════════════════════════════════════════════════════════
// 每个会话的第一轮对话结束后，自动调用 AI 生成简短标题
// 标题用于 --resume 列表展示
// ════════════════════════════════════════════════════════════
import { getActiveProvider } from '../core/config-store.ts';
import type { Message } from '../core/types.ts';

/** 生成会话标题（取前两条消息内容总结）*/
export async function generateSessionTitle(
  messages: Message[],
  model = 'deepseek-chat',
): Promise<string | null> {
  if (messages.length === 0) return null;

  const provider = await getActiveProvider();
  if (!provider) return null;

  // 只取前 2 条消息（用户 + 助手）
  const recent = messages.slice(0, 2);
  const conversation = recent
    .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
    .join('\n')
    .slice(0, 500);

  const systemPrompt = `你是一个标题生成器。根据对话内容生成一个简短的中文标题（不超过 20 字）。
要求：
- 只输出标题，不要任何其他内容
- 不要引号、不要标点
- 概括用户的核心需求
- 简洁有力`;

  try {
    const resp = await fetch(`${provider.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: conversation },
        ],
        max_tokens: 30,
        temperature: 0.3,
        stream: false,
      }),
    });

    if (!resp.ok) return null;
    const data = await resp.json() as any;
    const title = data.choices?.[0]?.message?.content?.trim();
    if (!title) return null;
    // 清理：去掉引号、换行
    return title.replace(/["'`\n]/g, '').slice(0, 30);
  } catch {
    return null;
  }
}

/** 更新会话标题（保存到 session 文件）*/
export async function updateSessionTitle(sessionId: string, title: string): Promise<void> {
  try {
    const { saveSession, loadSession } = await import('../core/session.ts');
    const data = await loadSession(sessionId);
    if (data) {
      await saveSession(sessionId, data.messages, data.plan, data.memoryDoc, title);
    }
  } catch {
    // 忽略错误
  }
}
