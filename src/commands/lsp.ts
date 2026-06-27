// ════════════════════════════════════════════════════════════
// /lsp — LSP 集成命令
// ════════════════════════════════════════════════════════════
// 命令：
//   /lsp status             查看 LSP 服务器状态
//   /lsp diagnose <file>    诊断指定文件
//   /lsp hover <file:line:col>  查看 hover 信息
//
// 需要 typescript-language-server 已安装（npm i -g typescript-language-server）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { isLSPAvailable, diagnoseFile, formatDiagnostics, getHover } from '../services/lsp/lspService.ts';

export const lspCommand: CommandDef = {
  name: 'lsp',
  description: 'LSP 集成：诊断 / hover / 状态',
  aliases: ['diag'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'status';

    // /lsp status
    if (sub === 'status') {
      const available = await isLSPAvailable();
      if (available) {
        ctx.store?.addSystemCard(
          'LSP 状态: ✓ 可用\n' +
          'Server: typescript-language-server\n' +
          '支持: 诊断 · 补全 · 跳转定义 · hover'
        );
      } else {
        ctx.store?.addSystemCard(
          'LSP 状态: ✗ 不可用\n' +
          '原因: typescript-language-server 未安装或启动失败\n\n' +
          '安装: npm i -g typescript-language-server typescript'
        );
      }
      return;
    }

    // /lsp diagnose <file>
    if (sub === 'diagnose' || sub === 'diag') {
      const file = ctx.args[1];
      if (!file) {
        ctx.store?.addErrorCard('用法: /lsp diagnose <file>');
        return;
      }
      ctx.store?.addSystemCard(`正在诊断 ${file}...`);
      const diags = await diagnoseFile(file);
      if (diags.length === 0) {
        ctx.store?.addSystemCard(`✓ ${file} 无诊断`);
      } else {
        const errCount = diags.filter((d) => d.severity === 'error').length;
        const warnCount = diags.filter((d) => d.severity === 'warning').length;
        ctx.store?.addSystemCard(
          `${file} · ${errCount} 错误 · ${warnCount} 警告\n\n${formatDiagnostics(diags)}`
        );
      }
      return;
    }

    // /lsp hover <file> <line> <col>
    if (sub === 'hover') {
      const file = ctx.args[1];
      const line = parseInt(ctx.args[2] ?? '1', 10) - 1;  // 转 0-based
      const col = parseInt(ctx.args[3] ?? '1', 10) - 1;
      if (!file || isNaN(line) || isNaN(col)) {
        ctx.store?.addErrorCard('用法: /lsp hover <file> <line> <col>');
        return;
      }
      const hover = await getHover(file, { line, character: col });
      if (!hover) {
        ctx.store?.addSystemCard('无 hover 信息');
      } else {
        ctx.store?.addSystemCard(`Hover:\n${hover.contents}`);
      }
      return;
    }

    // 未知
    ctx.store?.addSystemCard(
      'LSP 集成\n\n' +
      '用法:\n' +
      '  /lsp status                 查看状态\n' +
      '  /lsp diagnose <file>        诊断文件\n' +
      '  /lsp hover <file> <line> <col>  hover 信息\n\n' +
      '需先安装: npm i -g typescript-language-server typescript'
    );
  },
};
