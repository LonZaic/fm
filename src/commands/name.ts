// ════════════════════════════════════════════════════════════
// /name <称呼> — 设置 AI 对用户的称呼（支持改名）
// /ainame <名字> — 设置用户给 AI 起的名字（支持改名）
// ────────────────────────────────────────────────────────────
// 设置后注入系统提示词: AI 会用 <称呼> 称呼用户，自报为 <名字>。
// 不带参数 → 显示当前设置；带参数 → 更新（即改名）。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { loadUserPrefs, setUserName, setAiName } from '../services/userPrefs.ts';

export const nameCommand: CommandDef = {
  name: 'name',
  description: '设置 AI 对你的称呼（带参数=改名，不带=查看）',
  handler: (ctx: CommandContext) => {
    const arg = ctx.args.join(' ').trim();
    if (!arg) {
      const cur = loadUserPrefs().userName;
      ctx.store?.addSystemCard(
        cur ? `当前 AI 对你的称呼: 「${cur}」\n  输入 /name <新称呼> 改名` : '尚未设置称呼\n  输入 /name <称呼> 设置',
      );
      return;
    }
    setUserName(arg);
    ctx.store?.addSystemCard(`已设置 AI 对你的称呼为「${arg}」，AI 会在对话中这样称呼你`);
  },
};

export const ainameCommand: CommandDef = {
  name: 'ainame',
  description: '给 AI 起名字（带参数=改名，不带=查看）',
  handler: (ctx: CommandContext) => {
    const arg = ctx.args.join(' ').trim();
    if (!arg) {
      const cur = loadUserPrefs().aiName;
      ctx.store?.addSystemCard(
        cur ? `当前 AI 名字: 「${cur}」\n  输入 /ainame <新名字> 改名` : '尚未给 AI 起名\n  输入 /ainame <名字> 设置',
      );
      return;
    }
    setAiName(arg);
    ctx.store?.addSystemCard(`已给 AI 取名「${arg}」，AI 会用这个名字自报家门`);
  },
};
