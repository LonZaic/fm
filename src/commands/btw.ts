// ════════════════════════════════════════════════════════════
// commands/btw.ts — /btw 并行问问题（不中断主任务）
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "让 fm 干活时突然想问一个问题，输入 /btw 然后空格，写问题，
//    单独开并行进程回答，不中断任务"
//
// 实现：
//   - /btw <问题>  → 开一个并行子 agent 回答
//   - 主 agent 继续干活不受影响
//   - 答案以独立卡片显示（不混入主对话流）
//   - 答案显示完自动折叠，需要时展开
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { spawnBtwAgent } from '../core/agent/btwAgent.ts';

export const btwCommand: CommandDef = {
  name: 'btw',
  description: '并行问问题（不中断主任务，单独开子 agent 回答）',
  aliases: [],
  handler: async (ctx: CommandContext) => {
    const query = ctx.args.join(' ').trim();
    if (!query) {
      ctx.store?.addSystemCard('用法：/btw 你的问题（例如 /btw 这个函数是干嘛的）');
      return;
    }

    // 添加一个"思考中"的 btw 卡片
    const cardId = `btw-${Date.now()}`;
    ctx.store?.addCard({
      id: cardId,
      kind: 'btw',
      query,
      answer: '',
      status: 'thinking',
      collapsed: false,
      createdAt: Date.now(),
    } as any);

    // 异步开子 agent 回答（不 await，不阻塞主任务）
    spawnBtwAgent(query)
      .then((answer) => {
        ctx.store?.updateCard(cardId, {
          answer,
          status: 'done',
        } as any);
      })
      .catch((err) => {
        ctx.store?.updateCard(cardId, {
          answer: `回答失败：${err?.message ?? err}`,
          status: 'error',
        } as any);
      });

    // 立即返回，主任务继续
  },
};
