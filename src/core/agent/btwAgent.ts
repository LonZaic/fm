// ════════════════════════════════════════════════════════════
// core/agent/btwAgent.ts — /btw 并行子 agent
// ════════════════════════════════════════════════════════════
// 独立的轻量级 agent，专门回答 /btw 问题
// 不走主 agent 的 relay/plan/verify 流程，直接一问一答
// ════════════════════════════════════════════════════════════
import { createClient } from '../api-client.js';

const BTW_SYSTEM_PROMPT = `你是一个快速问答助手。用户在主 AI 干活时插嘴问了一个问题，你要快速简洁地回答。

规则：
1. 回答要短（3-5 句话），不要长篇大论
2. 不要动手改代码，只回答问题
3. 如果问题需要看代码，可以读取文件，但不要修改
4. 如果问题超出你的能力，诚实说"这个我不确定，建议等主 AI 干完再问"
5. 用中文回答`;

/**
 * 启动一个并行子 agent 回答 /btw 问题
 * 不阻塞主 agent，独立运行
 */
export async function spawnBtwAgent(query: string): Promise<string> {
  const api = await createClient();

  const result = await api.chat({
    model: '',
    system: BTW_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: query }],
    max_tokens: 800,
  });

  return result.text || '(空回答)';
}
