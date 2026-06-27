// ════════════════════════════════════════════════════════════
// /rewind — Checkpoint 回滚系统（借鉴 Claude Code rewind）
// ════════════════════════════════════════════════════════════
// 命令：
//   /rewind list              列出所有快照
//   /rewind back              回滚到上一个快照（最常用）
//   /rewind to <messageId>    回滚到指定消息的快照
//   /rewind latest            同 back
//   /rewind status            查看当前快照状态
//
// 原理：file-history.ts 在每轮 AI 回合结束自动 makeSnapshot
//   回滚时把所有跟踪文件恢复到目标快照状态
//   - 文件在快照存在 → 恢复内容
//   - 文件在快照是 null（原本不存在）→ 删除
//   - 文件在快照后新建 → 删除
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  listSnapshots,
  rewindToSnapshot,
  rewindToLatest,
  canRestore,
  getFileHistoryState,
} from '../core/agent/file-history.ts';

export const rewindCommand: CommandDef = {
  name: 'rewind',
  description: 'Checkpoint 回滚：恢复代码到之前的快照',
  aliases: ['checkpoint', 'revert'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'status';

    // /rewind status — 当前状态
    if (sub === 'status') {
      const state = getFileHistoryState();
      const snaps = listSnapshots();
      if (snaps.length === 0) {
        ctx.store?.addSystemCard(
          'Checkpoint 状态\n' +
          `跟踪文件: ${state.trackedFiles.size}\n` +
          `快照数: 0\n\n` +
          'AI 改文件时会自动创建快照，无需手动操作'
        );
      } else {
        const last = snaps[snaps.length - 1]!;
        ctx.store?.addSystemCard(
          'Checkpoint 状态\n' +
          `跟踪文件: ${state.trackedFiles.size}\n` +
          `快照数: ${snaps.length}\n` +
          `最近快照: ${formatTime(last.timestamp)} · ${last.fileCount} 个文件\n\n` +
          '用 /rewind list 查看 · /rewind back 回滚'
        );
      }
      return;
    }

    // /rewind list — 列出快照
    if (sub === 'list' || sub === 'ls') {
      const snaps = listSnapshots();
      if (snaps.length === 0) {
        ctx.store?.addSystemCard('暂无快照\nAI 改文件时会自动创建');
        return;
      }
      const lines = snaps.map((s, i) => {
        const time = formatTime(s.timestamp);
        const isLast = i === snaps.length - 1;
        return `  ${isLast ? '▸' : ' '} ${i + 1}. ${s.messageId.slice(0, 12)} · ${time} · ${s.fileCount} 文件`;
      });
      ctx.store?.addSystemCard(
        `快照列表 (${snaps.length}):\n${lines.join('\n')}\n\n` +
        '回滚: /rewind to <messageId> 或 /rewind back'
      );
      return;
    }

    // /rewind back 或 /rewind latest — 回滚到上一个快照
    if (sub === 'back' || sub === 'latest' || sub === 'undo') {
      const snaps = listSnapshots();
      if (snaps.length < 2) {
        ctx.store?.addSystemCard('可回滚的快照不足\n至少需要 2 个快照才能 back');
        return;
      }

      ctx.store?.addSystemCard('正在回滚到上一个快照...');
      try {
        const changed = await rewindToLatest();
        if (changed.length === 0) {
          ctx.store?.addSystemCard('回滚完成 · 无文件改动（已是该状态）');
        } else {
          const fileList = changed.map(f => `  • ${f}`).join('\n');
          ctx.store?.addSystemCard(
            `✓ 已回滚到上一个快照\n` +
            `恢复了 ${changed.length} 个文件:\n${fileList}`
          );
        }
      } catch (e: any) {
        ctx.store?.addErrorCard(`回滚失败: ${e?.message || e}`);
      }
      return;
    }

    // /rewind to <messageId> — 回滚到指定快照
    if (sub === 'to' || sub === 'restore') {
      const messageId = ctx.args[1];
      if (!messageId) {
        ctx.store?.addErrorCard('用法: /rewind to <messageId>\n用 /rewind list 查看 messageId');
        return;
      }
      if (!canRestore(messageId)) {
        ctx.store?.addErrorCard(`未找到该 messageId 的快照: ${messageId}\n用 /rewind list 查看`);
        return;
      }

      ctx.store?.addSystemCard(`正在回滚到 ${messageId.slice(0, 12)}...`);
      try {
        const changed = await rewindToSnapshot(messageId);
        if (changed.length === 0) {
          ctx.store?.addSystemCard('回滚完成 · 无文件改动');
        } else {
          const fileList = changed.map(f => `  • ${f}`).join('\n');
          ctx.store?.addSystemCard(
            `✓ 已回滚到 ${messageId.slice(0, 12)}\n` +
            `恢复了 ${changed.length} 个文件:\n${fileList}`
          );
        }
      } catch (e: any) {
        ctx.store?.addErrorCard(`回滚失败: ${e?.message || e}`);
      }
      return;
    }

    // 未知子命令
    ctx.store?.addSystemCard(
      'Checkpoint 回滚系统\n\n' +
      '用法:\n' +
      '  /rewind status           查看当前状态\n' +
      '  /rewind list             列出所有快照\n' +
      '  /rewind back             回滚到上一个快照（最常用）\n' +
      '  /rewind to <messageId>   回滚到指定快照\n\n' +
      '原理: AI 每轮结束自动创建快照，回滚会恢复所有跟踪文件'
    );
  },
};

/** 格式化时间 */
function formatTime(d: Date): string {
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return d.toLocaleString();
}
