// ════════════════════════════════════════════════════════════
// commands/dude.ts — /dude 并行子 agent 伙伴系统
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "此命令充当你的伙伴，他手底下有一群伙伴，你可以一直给他发信息，
//    他只负责传话给不同的伙伴，底下伙伴们不停的操作，你可以一直发信息，
//    它可以并行帮你传，无需等待子伙伴做好再传。
//    用于攥写报告、写ppt，比如一个子伙伴就负责1页啥的。
//    你有什么想法就头脑风暴就好，那么你就可以变主意，底层子伙伴可以一直改，
//    只要你一直啰嗦，就一直改"
//
// 设计思路（高效版）：
//   - /dude 启动一个"调度员"会话
//   - 用户每次发消息，调度员把任务分发给一个新子 agent 或已有子 agent
//   - 子 agent 在后台并行工作，结果实时反馈到 dude 卡片
//   - 用户可以随时发新消息调整方向（子 agent 收到新指令会改）
//   - 不等所有子 agent 完成，用户可以一直发
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { DudeSession } from '../core/agent/dudeSession.ts';

export const dudeCommand: CommandDef = {
  name: 'dude',
  description: '并行子 agent 伙伴系统（头脑风暴、写报告、做 PPT）',
  aliases: ['bro'],
  handler: async (ctx: CommandContext) => {
    const subCmd = ctx.args[0] || '';

    // /dude off → 结束会话
    if (subCmd === 'off' || subCmd === 'exit' || subCmd === 'end') {
      DudeSession.end();
      ctx.store?.addSystemCard('Dude 会话已结束 · 所有子伙伴停止工作');
      return;
    }

    // /dude status → 查看子伙伴状态
    if (subCmd === 'status' || subCmd === 'list') {
      const status = DudeSession.getStatus();
      if (status.buddies.length === 0) {
        ctx.store?.addSystemCard('当前没有 Dude 会话。输入 /dude <想法> 开始');
      } else {
        ctx.store?.addSystemCard(
          `Dude 会话进行中 · ${status.buddies.length} 个子伙伴\n` +
          status.buddies.map(b => `  ${b.name}: ${b.status} — ${b.task}`).join('\n')
        );
      }
      return;
    }

    // /dude <想法> → 开始或继续会话
    const idea = ctx.args.join(' ').trim();
    if (!idea) {
      // 单独 /dude → 显示当前状态
      const status = DudeSession.getStatus();
      if (!status.active) {
        ctx.store?.addSystemCard(
          'Dude — 并行子 agent 伙伴系统\n\n' +
          '用法：\n' +
          '  /dude <你的想法>  开始头脑风暴或派任务\n' +
          '  /dude <新想法>    继续发消息，子伙伴会调整\n' +
          '  /dude status      查看子伙伴状态\n' +
          '  /dude off         结束会话\n\n' +
          '例子：\n' +
          '  /dude 帮我写一份产品报告，分5部分\n' +
          '  /dude 第二部分要加图表\n' +
          '  /dude 第三部分太长了，精简一下'
        );
      } else {
        ctx.store?.addSystemCard(
          `Dude 会话进行中 · ${status.buddies.length} 个子伙伴工作中`
        );
      }
      return;
    }

    // 有想法 → 派给 DudeSession
    DudeSession.dispatch(idea, ctx.store);
  },
};
