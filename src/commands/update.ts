// ════════════════════════════════════════════════════════════
// /update <项目名> — 项目改完后重新派 agent 玩一遍，刷新评论
// ────────────────────────────────────────────────────────────
// 不论何时、在任何对话穿梭，只要 /update 项目名 都能立即刷新评论。
// 新评论追加到 comments.json（保留旧评论，用户可在 /jam 里手动删）。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { getRepoByName, appendComments, touchRepo } from '../services/jamHouse.ts';
import { runAgents, pickAgentCount } from '../services/jamHouseAgents.ts';
import { existsSync as fsExistsSync } from 'node:fs';

export const updateCommand: CommandDef = {
  name: 'update',
  description: 'Jam House: 重新派 agent 体验项目，刷新评论',
  handler: async (ctx: CommandContext) => {
    const name = ctx.args[0];
    if (!name) {
      ctx.store?.addSystemCard('用法: /update <项目名>\n  重新派 agent 体验项目，追加新评论');
      return;
    }

    const repo = getRepoByName(name);
    if (!repo) {
      ctx.store?.addSystemCard(`[update] 未找到项目「${name}」，输入 /jam 查看已发布项目`, 'warn');
      return;
    }

    // 项目路径可能已失效（用户删了或移走了）
    if (!fsExistsSync(repo.projectPath)) {
      ctx.store?.addSystemCard(
        `[update] 项目路径已失效: ${repo.projectPath}\n  请确认项目还在原位置，或 /jam 删除该仓库重新 /post`,
        'warn',
      );
      return;
    }

    const progressId = ctx.store?.addSystemCard(`正在重新派 agent 体验「${name}」…`);

    try {
      const comments = await runAgents({
        projectPath: repo.projectPath,
        fileCount: repo.fileCount,
        onProgress: (done, total, agentName) => {
          ctx.store?.updateCard(progressId!, {
            text: `正在重新派 agent 体验「${name}」… (${done}/${total} ${agentName} 完成)`,
          });
        },
      });

      appendComments(repo.repoKey, comments);
      touchRepo(repo.repoKey, pickAgentCount(repo.fileCount));

      ctx.store?.finishCard(progressId!, {
        text: `「${name}」已刷新！新增 ${comments.length} 条评论\n  输入 /jam 查看 · /submit ${name} 让 AI 修`,
        done: true,
      });
    } catch (err: any) {
      ctx.store?.finishCard(progressId!, {
        text: `[update] 失败: ${err?.message || String(err)}`,
        done: true,
      });
    }
  },
};
