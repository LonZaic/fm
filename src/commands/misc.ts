// ════════════════════════════════════════════════════════════
// 杂项命令: /clear /exit /mode（通过 store 添加卡片）
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { setAborted } from '../services/agentActivity.ts';

export const clearCommand: CommandDef = {
  name: 'clear',
  description: '清空当前会话并新建',
  aliases: ['new'],
  handler: async (ctx) => {
    await ctx.session.save();
    ctx.session.newSession();
    ctx.state.messages = [];
    ctx.state.plan = null;
    ctx.store?.dispatch({ type: 'clear' });
    ctx.store?.addSystemCard('已新建会话');
  },
};

export const exitCommand: CommandDef = {
  name: 'exit',
  description: '退出 FM CLI（弹确认窗，Enter 退出 / Esc 取消）',
  aliases: ['quit', 'q'],
  handler: async (ctx) => {
    // 触发确认窗（实际退出由 ExitConfirm 组件处理）
    ctx.store?.dispatch({ type: 'setMeta', patch: { exitConfirm: true } as any });
  },
};

/** 真正执行退出：保存会话 + 切断 AI API 连接 + 进程退出
 *  这是最后一道防线：确保所有进行中的 fetch 被 abort，不会后台烧钱 */
export async function performExit(): Promise<void> {
  // 1. 切断所有 AI API 调用（abort 所有进行中的 fetch）
  setAborted();
  // 2. 给 fetch 一点时间响应 abort（避免进程退出时连接悬挂）
  await new Promise(r => setTimeout(r, 200));
  // 3. 退出进程
  process.exit(0);
}

export const taskModeCommand: CommandDef = {
  name: 'taskmode',
  description: '切换任务模式 (auto|plan|explore|simple)',
  aliases: ['tm'],
  handler: (ctx) => {
    const mode = ctx.args[0] as 'auto' | 'plan' | 'explore' | 'simple' | undefined;
    if (!mode || !['auto', 'plan', 'explore', 'simple'].includes(mode)) {
      ctx.store?.addSystemCard(`当前任务模式: ${ctx.getMode()}\n用法: /taskmode <auto|plan|explore|simple>`);
      return;
    }
    ctx.setMode(mode);
    ctx.store?.addSystemCard(`任务模式切换为 ${mode}`);
  },
};
