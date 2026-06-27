// ════════════════════════════════════════════════════════════
// /sessions — 会话管理（通过 store 添加 SessionsCard）
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import type { SessionInfo } from '../tui/state/cards.js';

export const sessionsCommand: CommandDef = {
  name: 'sessions',
  description: '列出/加载/删除会话',
  aliases: ['session', 's'],
  handler: async (ctx) => {
    const subCmd = ctx.args[0] || 'list';

    if (subCmd === 'list') {
      const sessions = await ctx.session.list();
      const infos: SessionInfo[] = sessions.map((s: any) => ({
        id: s.id,
        name: s.name,
        updatedAt: s.updatedAt,
        createdAt: s.createdAt,
        projectPaths: s.projectPaths,
        isCurrent: s.id === ctx.session.getId(),
      }));
      ctx.store?.addSessionsCard(infos);
    } else if (subCmd === 'load' || subCmd === 'open') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('请指定会话 ID');
        return;
      }
      const ok = await ctx.session.load(id);
      if (ok) {
        ctx.state.messages = ctx.session.getMessages();
        ctx.state.plan = ctx.session.getPlan();
        ctx.state.memoryDoc = ctx.session.getMemoryDoc();
        ctx.store?.addSystemCard(`已加载会话 ${id.slice(0, 8)}`);
      } else {
        ctx.store?.addErrorCard(`会话 ${id.slice(0, 8)} 不存在`);
      }
    } else if (subCmd === 'delete' || subCmd === 'rm') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('请指定会话 ID');
        return;
      }
      await ctx.session.delete(id);
      ctx.store?.addSystemCard(`已删除会话 ${id.slice(0, 8)}`);
    } else {
      ctx.store?.addSystemCard('用法: /sessions [list|load|delete] [id]');
    }
  },
};
