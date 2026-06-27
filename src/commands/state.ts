// ════════════════════════════════════════════════════════════
// /state — 查看项目状态（目标/步骤/资料/失败/待办/确认）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { getProjectState, resetProjectState } from '../services/projectState.ts';

export const stateCommand: CommandDef = {
  name: 'state',
  description: '查看项目状态（目标/已完成/待办/资料/失败）',
  aliases: ['st'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? '';

    // /state reset — 重置
    if (sub === 'reset' || sub === 'clear') {
      resetProjectState();
      ctx.store?.addSystemCard('✓ 项目状态已重置');
      return;
    }

    const s = getProjectState();
    const lines: string[] = [];

    lines.push('═══ 项目状态 ═══');
    lines.push(`🎯 目标: ${s.goal || '(未设置)'}`);
    lines.push(`⏱ 已用时: ${Math.round((Date.now() - s.startedAt) / 1000)}s · 版本: v${s.version}`);

    if (s.doneSteps.length > 0) {
      lines.push(`\n✅ 已完成 (${s.doneSteps.length}):`);
      s.doneSteps.forEach((step, i) => lines.push(`  ${i + 1}. ${step}`));
    }

    const activeTodos = s.pendingTodos.filter(t => t.status !== 'done');
    if (activeTodos.length > 0) {
      lines.push(`\n📋 待办 (${activeTodos.length}):`);
      activeTodos.forEach(t => {
        const icon = t.status === 'in_progress' ? '🔄' : t.status === 'blocked' ? '🚫' : '⬜';
        const pri = t.priority === 'high' ? '🔴' : t.priority === 'low' ? '🔵' : '🟡';
        lines.push(`  ${icon}${pri} ${t.text}`);
      });
    }

    if (s.references.length > 0) {
      lines.push(`\n📚 已查资料 (${s.references.length}):`);
      s.references.forEach(r => {
        const icon = r.kind === 'file' ? '📄' : r.kind === 'url' ? '🔗' : r.kind === 'search' ? '🔍' : '📖';
        lines.push(`  ${icon} ${r.source}`);
      });
    }

    const unresolved = s.failures.filter(f => !f.resolved);
    if (unresolved.length > 0) {
      lines.push(`\n⚠️ 未解决失败 (${unresolved.length}):`);
      unresolved.forEach(f => lines.push(`  ❌ ${f.what} (尝试 ${f.attempt} 次)`));
    }

    const resolved = s.failures.filter(f => f.resolved);
    if (resolved.length > 0) {
      lines.push(`\n✓ 已解决失败: ${resolved.length} 个`);
    }

    const pendingConfirms = s.confirmations.filter(c => c.status === 'pending');
    if (pendingConfirms.length > 0) {
      lines.push(`\n❓ 待确认 (${pendingConfirms.length}):`);
      pendingConfirms.forEach(c => lines.push(`  ? ${c.question}`));
    }

    lines.push('\n💡 /state reset 可重置状态');

    ctx.store?.addSystemCard(lines.join('\n'));
  },
};
