// ════════════════════════════════════════════════════════════
// /sleep — 查看 AI 等待/休眠/监控/cron 状态
// /cron — 管理持久化定时任务（resume/delete/list）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  listActiveMonitors, listActiveSleeps, listCrons,
  scheduleCron, deleteCron, type CronJob,
} from '../services/sleepService.ts';

export const sleepCommand: CommandDef = {
  name: 'sleep',
  description: '查看 AI 等待/休眠/监控/cron 状态',
  handler: async (ctx: CommandContext) => {
    const monitors = listActiveMonitors();
    const sleeps = listActiveSleeps();
    const crons = listCrons();

    const lines: string[] = [];
    lines.push('═══ AI 等待/休眠状态 ═══');

    if (sleeps.length === 0 && monitors.length === 0 && crons.length === 0) {
      lines.push('（当前无活跃的等待/监控/cron）');
      lines.push('');
      lines.push('💡 AI 运行时会自动用 wait_for_* 工具，无需手动管理');
      lines.push('   预测性休眠：AI 说"等编译完成"时自动建议用 wait_for_command');
      lines.push('   错误自唤醒：监控到错误信号会自动唤醒 AI 处理');
    } else {
      if (sleeps.length > 0) {
        lines.push(`\n⏰ 活跃等待 (${sleeps.length}):`);
        sleeps.forEach(s => {
          const elapsed = Math.round((Date.now() - s.startedAt) / 1000);
          lines.push(`  • ${s.id} · ${s.kind} · 已等 ${elapsed}s`);
        });
      }

      if (monitors.length > 0) {
        lines.push(`\n👁 活跃监控 (${monitors.length}):`);
        monitors.forEach(m => {
          lines.push(`  • ${m.id} · ${m.path}`);
        });
      }

      if (crons.length > 0) {
        lines.push(`\n🔁 持久化定时任务 (${crons.length}) · 默认不自动启动：`);
        crons.forEach(c => {
          const sched = c.schedule.type === 'interval'
            ? `每 ${c.schedule.seconds ?? 0}s`
            : c.schedule.at ? `于 ${new Date(c.schedule.at).toLocaleString()}` : '一次性';
          lines.push(`  • ${c.id} · ${sched} · ${c.enabled ? '✓ 启用' : '✗ 停用'} · ${c.message.slice(0, 30)}`);
        });
        lines.push('');
        lines.push('用 /cron resume <id|all> 恢复 · /cron delete <id> 删除');
      }
    }

    ctx.store?.addSystemCard(lines.join('\n'));
  },
};

// /cron resume <id|all>  — 恢复持久化定时任务（用户显式触发，不自动烧钱）
// /cron delete <id>      — 删除某个定时任务
// /cron list             — 列出所有
export const cronCommand: CommandDef = {
  name: 'cron',
  description: '管理持久化定时任务（resume/delete/list）',
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'list';
    const id = ctx.args[1];
    const crons = listCrons();

    if (sub === 'list') {
      if (crons.length === 0) {
        ctx.store?.addSystemCard('无持久化定时任务');
        return;
      }
      const list = crons.map(c => {
        const sched = c.schedule.type === 'interval'
          ? `每 ${c.schedule.seconds ?? 0}s`
          : c.schedule.at ? `于 ${new Date(c.schedule.at).toLocaleString()}` : '一次性';
        return `  • ${c.id} · ${sched} · ${c.message.slice(0, 40)}`;
      }).join('\n');
      ctx.store?.addSystemCard(`持久化定时任务 (${crons.length}):\n${list}`);
      return;
    }

    if (sub === 'resume') {
      if (!id) {
        ctx.store?.addErrorCard('用法: /cron resume <id|all>');
        return;
      }
      const toResume: CronJob[] = id === 'all' ? crons : crons.filter(c => c.id === id);
      if (toResume.length === 0) {
        ctx.store?.addErrorCard(`未找到定时任务: ${id}`);
        return;
      }
      for (const job of toResume) {
        scheduleCron(job);
      }
      ctx.store?.addSystemCard(
        `已恢复 ${toResume.length} 个定时任务\n` +
        `⚠️ 触发时会显示通知，不会自动调 AI（输入 /resume 让 AI 处理）`
      );
      return;
    }

    if (sub === 'delete' || sub === 'remove') {
      if (!id) {
        ctx.store?.addErrorCard('用法: /cron delete <id>');
        return;
      }
      const ok = deleteCron(id);
      ctx.store?.addSystemCard(ok ? `已删除定时任务: ${id}` : `未找到: ${id}`);
      return;
    }

    ctx.store?.addErrorCard('用法: /cron <list|resume|delete> [id]');
  },
};
