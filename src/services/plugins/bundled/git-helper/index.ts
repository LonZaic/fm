// ════════════════════════════════════════════════════════════
// bundled/git-helper — 内置 Git 辅助 plugin 示例
// ════════════════════════════════════════════════════════════
// 演示 plugin 能力：注册命令 + 注入系统提示 + 注册 hook
// ════════════════════════════════════════════════════════════
import { execSync } from 'child_process';
import type { PluginContext, PluginModule } from '../../types.ts';

const gitHelper: PluginModule = {
  async setup(ctx: PluginContext): Promise<void> {
    ctx.log('git-helper plugin 加载中');

    // 注入系统提示：让 AI 知道有 git 工具
    ctx.injectSystemPrompt(
      '可用工具: git-status（查看 git 状态）、git-diff（查看改动）'
    );

    // 注册命令：/git-status
    ctx.registerCommand({
      name: 'git-status',
      description: '查看当前 git 状态（plugin: git-helper）',
      aliases: ['gs'],
      handler: async () => {
        try {
          const out = execSync('git status --short', { encoding: 'utf-8', cwd: ctx.cwd });
          ctx.log(`Git Status:\n${out || '无改动'}`);
        } catch (e) {
          ctx.log(`git status 失败: ${e}`);
        }
      },
    });

    // 注册 hook：每次 AI 回复后记录到日志
    ctx.onHook('afterMessage', async (hookCtx) => {
      if (hookCtx.event === 'afterMessage') {
        ctx.log(`AI 回复完成（hook 触发）`);
      }
    });
  },
};

export default gitHelper;
