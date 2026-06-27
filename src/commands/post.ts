// ════════════════════════════════════════════════════════════
// /post <项目名> — 发布当前项目到 Jam House
// ────────────────────────────────────────────────────────────
// 把 cwd 对应的项目发布到 Jam House 虚拟社区，派 N 个 AI agent
// 像人一样体验项目（扫 bug / 写测试 / 模拟点击 / 提意见 / 骂 / 许愿），
// 生成的评论落库到 comments.json，用户可 /jam 查看、/submit 让 AI 修。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { resolve } from 'node:path';
import { looksLikeProject } from '../services/project-paths.ts';
import { publishRepo, type PublishResult } from '../services/jamHouse.ts';
import { runAgents, pickAgentCount } from '../services/jamHouseAgents.ts';

export const postCommand: CommandDef = {
  name: 'post',
  description: 'Jam House: 发布当前项目，派 agent 体验并评论',
  handler: async (ctx: CommandContext) => {
    const name = ctx.args[0];
    if (!name) {
      ctx.store?.addSystemCard('用法: /post <项目名>\n  把当前目录的项目发布到 Jam House，agent 会自动体验并评论');
      return;
    }

    const projectPath = resolve(process.cwd());
    if (!looksLikeProject(projectPath)) {
      ctx.store?.addSystemCard(
        `[post] 当前目录不是项目（${projectPath}）\n  需含 .git / package.json / pyproject.toml 等项目标记`,
        'warn',
      );
      return;
    }

    // ── 1. 发布仓库 ──
    const result: PublishResult = publishRepo(name, projectPath);
    if (!result.ok || !result.repoKey) {
      ctx.store?.addSystemCard(`[post] 发布失败: ${result.error}`, 'warn');
      return;
    }

    // ── 2. 派 agent 体验（异步，实时进度）──
    const progressId = ctx.store?.addSystemCard(
      `「${name}」已发布到 Jam House！\n正在派 agent 体验项目…`,
    );

    try {
      const comments = await runAgents({
        projectPath,
        fileCount: 0,  // publishRepo 已统计过，runAgents 内部会重新采样
        onProgress: (done, total, agentName) => {
          ctx.store?.updateCard(progressId!, {
            text: `「${name}」已发布到 Jam House！\n正在派 agent 体验项目… (${done}/${total} ${agentName} 完成)`,
          });
        },
      });

      // 落库评论
      const { appendComments, touchRepo } = await import('../services/jamHouse.ts');
      appendComments(result.repoKey, comments);
      touchRepo(result.repoKey, pickAgentCount(comments.length));

      ctx.store?.finishCard(progressId!, {
        text: `「${name}」成功发布到 Jam House！\n${comments.length} 条 agent 评论已生成\n  输入 /jam 查看评论 · /submit ${name} 让 AI 修`,
        done: true,
      });
    } catch (err: any) {
      ctx.store?.finishCard(progressId!, {
        text: `[post] agent 体验失败: ${err?.message || String(err)}\n  仓库已发布，可 /update ${name} 重试`,
        done: true,
      });
    }
  },
};
