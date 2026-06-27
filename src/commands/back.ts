// ════════════════════════════════════════════════════════════
// commands/back.ts — /back 代码回退（历史3版，交互式选择）
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "系统底层保留历史3版的代码，如果想回退只需要输入 /back
//    然后按上下键选123，enter选定确定，123后面有ai自己总结的这一版是干嘛的"
//
// 实现：
//   - 数据来源：file-history.ts 的 listSnapshots（每轮 AI 工具执行后自动拍快照）
//   - 不依赖 git stash（避免污染用户自己的 stash）
//   - /back → 取最近3个快照 → 显示交互式卡片（↑↓选择 + Enter确认）
//   - 每个快照有 summary（本轮工具调用摘要，如"write_file(x.ts) · cmd(npm test)"）
//   - 确认后 BackCard 组件调 rewindToSnapshot 恢复文件
//
// 注意：回退后当前版本不会自动存快照（如需可手动 /rewind status 查看）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { listSnapshots } from '../core/agent/file-history.ts';

const MAX_BACK_VERSIONS = 3;

export const backCommand: CommandDef = {
  name: 'back',
  description: '回退到历史版本（保留最近3版，↑↓ 选择，Enter 确认）',
  aliases: ['rollback'],
  handler: async (ctx: CommandContext) => {
    const allSnapshots = listSnapshots();

    if (allSnapshots.length === 0) {
      ctx.store?.addSystemCard(
        '没有可回退的历史版本\n' +
        '系统会在 AI 每轮工具执行后自动拍快照，无需手动操作'
      );
      return;
    }

    // 取最近 MAX_BACK_VERSIONS 个快照，倒序排列（1=最新, N=最旧）
    const recent = allSnapshots.slice(-MAX_BACK_VERSIONS).reverse();

    // 转成 BackCard 需要的格式
    const snapshots = recent.map(s => ({
      messageId: s.messageId,
      summary: s.summary || `${s.fileCount} 个文件改动`,
      timestamp: s.timestamp.getTime(),
      fileCount: s.fileCount,
    }));

    // 添加交互式选择卡片
    const cardId = `back-${Date.now()}`;
    ctx.store?.addCard({
      id: cardId,
      kind: 'back',
      snapshots,
      selected: 0,
      status: 'pending',
    } as any);
  },
};
