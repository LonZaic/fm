// ════════════════════════════════════════════════════════════
// /skillshop /mcpshop — 商城入口
// ────────────────────────────────────────────────────────────
// 触发 ShopPicker overlay，用户在里面浏览/搜索/安装/卸载
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { listInstalled } from '../services/shopService.ts';

export const skillshopCommand: CommandDef = {
  name: 'skillshop',
  description: '方法论商城: 浏览/搜索/安装/卸载方法论',
  aliases: ['skillshop', 'sshop'],
  handler: (ctx: CommandContext) => {
    // 支持 /skillshop list 直接显示已安装
    if (ctx.args[0] === 'list' || ctx.args[0] === 'installed') {
      const mine = listInstalled('skills');
      if (mine.length === 0) {
        ctx.store?.addSystemCard('尚未安装任何方法论\n输入 /skillshop 进入商城浏览');
        return;
      }
      const lines = mine.map(s => `  ✓ ${s.name} — ${s.summary}`);
      ctx.store?.addSystemCard(`已安装方法论 (${mine.length}):\n${lines.join('\n')}`);
      return;
    }
    // 触发 overlay
    ctx.store?.dispatch({ type: 'setMeta', patch: { skillShop: true } as any });
  },
};

export const mcpshopCommand: CommandDef = {
  name: 'mcpshop',
  description: 'MCP 工具商城: 浏览/搜索/安装/卸载 MCP',
  aliases: ['mcpshop', 'mshop'],
  handler: (ctx: CommandContext) => {
    if (ctx.args[0] === 'list' || ctx.args[0] === 'installed') {
      const mine = listInstalled('mcps');
      if (mine.length === 0) {
        ctx.store?.addSystemCard('尚未安装任何 MCP\n输入 /mcpshop 进入商城浏览');
        return;
      }
      const lines = mine.map(m => `  ✓ ${m.name} — ${m.summary}`);
      ctx.store?.addSystemCard(`已安装 MCP (${mine.length}):\n${lines.join('\n')}`);
      return;
    }
    ctx.store?.dispatch({ type: 'setMeta', patch: { mcpShop: true } as any });
  },
};
