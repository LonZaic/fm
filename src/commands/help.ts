// ════════════════════════════════════════════════════════════
// /help — 显示所有命令（通过 store 添加 HelpCard）
// ════════════════════════════════════════════════════════════
import { listCommandNames } from './index.ts';
import type { CommandDef } from './index.ts';

export const helpCommand: CommandDef = {
  name: 'help',
  description: '显示所有可用命令',
  aliases: ['h', '?'],
  handler: (ctx) => {
    const entries = listCommandNames().map((c) => ({
      name: c.name,
      desc: c.desc,
      aliases: c.aliases,
    }));
    ctx.store?.addHelpCard(entries);
  },
};
