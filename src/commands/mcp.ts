// ════════════════════════════════════════════════════════════
// /mcp — MCP 管理命令（含 OAuth/reconnect/marketplace）
// ════════════════════════════════════════════════════════════
// 命令：
//   /mcp list                       已安装工具
//   /mcp catalog                    市场目录
//   /mcp install <name>             从市场安装
//   /mcp uninstall <name>           卸载
//   /mcp search <query>             搜索市场
//   /mcp connections                连接状态
//   /mcp reconnect <serverId>       手动重连
//   /mcp oauth <serverId>           触发 OAuth 授权
//   /mcp oauth-status <serverId>    查看 OAuth 状态
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { getMcpCatalog, installMcpTool, uninstallMcpTool } from '../core/mcp/registry.ts';
import {
  listMarketplace,
  findInMarketplace,
  searchMarketplace,
  getMarketplaceSummary,
} from '../core/mcp/marketplace.ts';
import {
  listConnections,
  reconnect as mcpReconnect,
} from '../core/mcp/reconnect.ts';
import { getTokens, clearTokens, authorize, getConfig } from '../core/mcp/oauth.ts';

export const mcpCommand: CommandDef = {
  name: 'mcp',
  description: 'MCP 管理：工具市场 / 安装 / OAuth / 重连',
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'list';

    // /mcp list
    if (sub === 'list') {
      const catalog = getMcpCatalog();
      const installed = catalog.filter((c) => c.installed);
      if (installed.length === 0) {
        ctx.store?.addSystemCard('暂无已安装 MCP 工具\n用 /mcp catalog 查看市场');
        return;
      }
      const lines = installed.map((c) => `  ${c.name} · ${c.description} · 参数: ${c.params}`);
      ctx.store?.addSystemCard(`已安装 MCP 工具 (${installed.length}):\n${lines.join('\n')}`);
      return;
    }

    // /mcp catalog
    if (sub === 'catalog' || sub === 'market') {
      ctx.store?.addSystemCard(getMarketplaceSummary());
      return;
    }

    // /mcp search <query>
    if (sub === 'search') {
      const q = ctx.args.slice(1).join(' ');
      if (!q) {
        ctx.store?.addErrorCard('用法: /mcp search <关键词>');
        return;
      }
      const results = searchMarketplace(q);
      if (results.length === 0) {
        ctx.store?.addSystemCard(`未找到匹配 "${q}" 的 MCP server`);
        return;
      }
      const lines = results.map((e) => `  ${e.id} · ${e.name} · ${e.description}`);
      ctx.store?.addSystemCard(`搜索结果 (${results.length}):\n${lines.join('\n')}`);
      return;
    }

    // /mcp install <name>
    if (sub === 'install') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addErrorCard('用法: /mcp install <name>');
        return;
      }
      // 先查本地扩展
      const local = await installMcpTool(name);
      if (local) {
        ctx.store?.addSystemCard(`✓ 已安装本地 MCP 工具: ${local.name}`);
        return;
      }
      // 再查市场
      const entry = findInMarketplace(name);
      if (!entry) {
        ctx.store?.addErrorCard(`未找到 MCP server: ${name}\n用 /mcp catalog 查看市场`);
        return;
      }
      ctx.store?.addSystemCard(
        `市场安装: ${entry.name}\n` +
        `类型: ${entry.install.type}\n` +
        `命令: ${entry.install.command} ${(entry.install.args ?? []).join(' ')}` +
        (entry.install.env ? `\n环境变量: ${Object.keys(entry.install.env).join(', ')}` : '') +
        (entry.requiresOAuth ? '\n⚠ 需要 OAuth 授权（用 /mcp oauth <id>）' : '') +
        `\n\n注：实际启动需要写配置文件，此处仅展示安装信息`
      );
      return;
    }

    // /mcp uninstall <name>
    if (sub === 'uninstall') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addErrorCard('用法: /mcp uninstall <name>');
        return;
      }
      const ok = uninstallMcpTool(name);
      if (ok) {
        ctx.store?.addSystemCard(`✓ 已卸载 ${name}`);
      } else {
        ctx.store?.addErrorCard(`未安装: ${name}`);
      }
      return;
    }

    // /mcp connections
    if (sub === 'connections' || sub === 'conn') {
      const conns = listConnections();
      if (conns.length === 0) {
        ctx.store?.addSystemCard('暂无 MCP 连接');
        return;
      }
      const lines = conns.map((c) => {
        const status = {
          connected: '●',
          disconnected: '○',
          reconnecting: '◐',
          failed: '✗',
        }[c.state];
        const last = c.lastConnectedAt ? new Date(c.lastConnectedAt).toLocaleString() : '-';
        return `  ${status} ${c.serverId} · ${c.state} · 重试${c.retryCount} · 上次连接: ${last}` +
          (c.lastError ? `\n      错误: ${c.lastError}` : '');
      });
      ctx.store?.addSystemCard(`MCP 连接 (${conns.length}):\n${lines.join('\n')}`);
      return;
    }

    // /mcp reconnect <serverId>
    if (sub === 'reconnect') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /mcp reconnect <serverId>');
        return;
      }
      ctx.store?.addSystemCard(`正在重连 ${id}...`);
      const ok = await mcpReconnect(id);
      if (ok) {
        ctx.store?.addSystemCard(`✓ ${id} 已重连`);
      } else {
        ctx.store?.addErrorCard(`✗ ${id} 重连失败`);
      }
      return;
    }

    // /mcp oauth <serverId>
    if (sub === 'oauth') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /mcp oauth <serverId>');
        return;
      }
      const config = await getConfig(id);
      if (!config) {
        ctx.store?.addErrorCard(`未找到 ${id} 的 OAuth 配置`);
        return;
      }
      ctx.store?.addSystemCard(`启动 OAuth 授权 ${id}...\n请在浏览器中完成授权`);
      try {
        await authorize(id, config);
        ctx.store?.addSystemCard(`✓ ${id} OAuth 授权成功`);
      } catch (e: any) {
        ctx.store?.addErrorCard(`OAuth 失败: ${e?.message || e}`);
      }
      return;
    }

    // /mcp oauth-status <serverId>
    if (sub === 'oauth-status') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /mcp oauth-status <serverId>');
        return;
      }
      const tokens = await getTokens(id);
      if (!tokens) {
        ctx.store?.addSystemCard(`${id}: 未授权`);
        return;
      }
      const expired = tokens.expiresAt < Date.now();
      const expDate = new Date(tokens.expiresAt).toLocaleString();
      ctx.store?.addSystemCard(
        `${id} OAuth 状态:\n` +
        `Token 类型: ${tokens.tokenType}\n` +
        `过期: ${expired ? '✗ 已过期' : '✓ 有效'} (${expDate})\n` +
        `Scope: ${tokens.scope ?? '-'}\n` +
        `Refresh Token: ${tokens.refreshToken ? '有' : '无'}`
      );
      return;
    }

    // /mcp oauth-clear <serverId>
    if (sub === 'oauth-clear') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /mcp oauth-clear <serverId>');
        return;
      }
      await clearTokens(id);
      ctx.store?.addSystemCard(`✓ 已清除 ${id} 的 OAuth token`);
      return;
    }

    // 未知
    ctx.store?.addSystemCard(
      'MCP 管理\n\n' +
      '用法:\n' +
      '  /mcp list                       已安装工具\n' +
      '  /mcp catalog                    市场目录\n' +
      '  /mcp search <query>             搜索市场\n' +
      '  /mcp install <name>             安装\n' +
      '  /mcp uninstall <name>           卸载\n' +
      '  /mcp connections                连接状态\n' +
      '  /mcp reconnect <serverId>       手动重连\n' +
      '  /mcp oauth <serverId>           OAuth 授权\n' +
      '  /mcp oauth-status <serverId>    OAuth 状态\n' +
      '  /mcp oauth-clear <serverId>     清除 OAuth'
    );
  },
};
