// ════════════════════════════════════════════════════════════
// /plugin — Plugin 系统管理命令
// ════════════════════════════════════════════════════════════
// 命令：
//   /plugin list                列出所有 plugin
//   /plugin reload              重新加载所有 plugin
//   /plugin enable <id>         启用
//   /plugin disable <id>        禁用
//   /plugin info <id>           查看详情
//   /plugin commands            查看已注册命令
//   /plugin tools               查看已注册工具
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  loadAllPlugins,
  listPlugins,
  setPluginEnabled,
  getPluginCommands,
  getPluginTools,
} from '../services/plugins/pluginManager.ts';

let loaded = false;

export const pluginCommand: CommandDef = {
  name: 'plugin',
  description: 'Plugin 系统：管理命令/工具/hook 扩展',
  aliases: ['plugins'],
  handler: async (ctx: CommandContext) => {
    // 首次调用懒加载
    if (!loaded) {
      await loadAllPlugins();
      loaded = true;
    }

    const sub = ctx.args[0] ?? 'list';

    // /plugin list
    if (sub === 'list' || sub === 'ls') {
      const plugins = listPlugins();
      if (plugins.length === 0) {
        ctx.store?.addSystemCard('暂无 plugin');
        return;
      }
      const lines = plugins.map((p) => {
        const status = p.status === 'loaded' ? '✓' : p.status === 'error' ? '✗' : '○';
        const enabled = p.manifest.enabled ? '启用' : '禁用';
        const src = p.manifest.source;
        return `  ${status} ${p.manifest.id} v${p.manifest.version} · ${enabled} · ${src}\n      ${p.manifest.description}` +
          (p.error ? `\n      错误: ${p.error}` : '');
      });
      ctx.store?.addSystemCard(`Plugin 列表 (${plugins.length}):\n${lines.join('\n')}`);
      return;
    }

    // /plugin reload
    if (sub === 'reload') {
      loaded = false;
      await loadAllPlugins();
      loaded = true;
      ctx.store?.addSystemCard('✓ 已重新加载所有 plugin');
      return;
    }

    // /plugin enable <id>
    if (sub === 'enable') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /plugin enable <id>');
        return;
      }
      await setPluginEnabled(id, true);
      ctx.store?.addSystemCard(`✓ 已启用 ${id}`);
      return;
    }

    // /plugin disable <id>
    if (sub === 'disable') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /plugin disable <id>');
        return;
      }
      await setPluginEnabled(id, false);
      ctx.store?.addSystemCard(`✓ 已禁用 ${id}`);
      return;
    }

    // /plugin info <id>
    if (sub === 'info') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /plugin info <id>');
        return;
      }
      const p = listPlugins().find((x) => x.manifest.id === id);
      if (!p) {
        ctx.store?.addErrorCard(`plugin 不存在: ${id}`);
        return;
      }
      ctx.store?.addSystemCard(
        `Plugin 详情\n` +
        `ID: ${p.manifest.id}\n` +
        `名称: ${p.manifest.name}\n` +
        `版本: ${p.manifest.version}\n` +
        `描述: ${p.manifest.description}\n` +
        `作者: ${p.manifest.author ?? '-'}\n` +
        `状态: ${p.status}\n` +
        `来源: ${p.manifest.source}\n` +
        `路径: ${p.manifest.path}\n` +
        `启用: ${p.manifest.enabled}\n` +
        `命令数: ${p.commands.length}\n` +
        `工具数: ${p.tools.length}` +
        (p.error ? `\n错误: ${p.error}` : '')
      );
      return;
    }

    // /plugin commands
    if (sub === 'commands') {
      const cmds = getPluginCommands();
      if (cmds.length === 0) {
        ctx.store?.addSystemCard('暂无已注册命令');
        return;
      }
      const lines = cmds.map((c) => `  /${c.name} (${c.pluginId}) · ${c.description}`);
      ctx.store?.addSystemCard(`Plugin 命令 (${cmds.length}):\n${lines.join('\n')}`);
      return;
    }

    // /plugin tools
    if (sub === 'tools') {
      const tools = getPluginTools();
      if (tools.length === 0) {
        ctx.store?.addSystemCard('暂无已注册工具');
        return;
      }
      const lines = tools.map((t) => `  ${t.name} (${t.pluginId}) · ${t.description}`);
      ctx.store?.addSystemCard(`Plugin 工具 (${tools.length}):\n${lines.join('\n')}`);
      return;
    }

    // 未知
    ctx.store?.addSystemCard(
      'Plugin 系统\n\n' +
      '用法:\n' +
      '  /plugin list                列出所有\n' +
      '  /plugin reload              重新加载\n' +
      '  /plugin enable <id>         启用\n' +
      '  /plugin disable <id>        禁用\n' +
      '  /plugin info <id>           详情\n' +
      '  /plugin commands            查看命令\n' +
      '  /plugin tools               查看工具\n\n' +
      'Plugin 可注入：命令 / 工具 / 系统提示 / hook\n' +
      'Plugin 目录: ~/.forgemeteor/plugins/'
    );
  },
};
