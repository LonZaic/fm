// ════════════════════════════════════════════════════════════
// /jam — 打开 Jam House 主页
// ────────────────────────────────────────────────────────────
// 触发 JamHouseOverlay：浏览已发布仓库、搜索、进入评论页、
// 挑选评论到待存区、删除/重命名仓库。高级淡红主题。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { listRepos } from '../services/jamHouse.ts';

export const jamCommand: CommandDef = {
  name: 'jam',
  description: 'Jam House: 浏览/管理已发布项目，查看 agent 评论',
  handler: (ctx: CommandContext) => {
    const repos = listRepos();
    if (repos.length === 0) {
      ctx.store?.addSystemCard(
        'Jam House 还是空的\n  做好项目后输入 /post <项目名> 发布，agent 会自动体验并评论',
      );
      return;
    }
    // 触发 overlay（meta.jamHouse = true）
    ctx.store?.dispatch({ type: 'setMeta', patch: { jamHouse: true } as any });
  },
};
