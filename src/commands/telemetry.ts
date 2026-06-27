// ════════════════════════════════════════════════════════════
// /telemetry — 错误监控 + 埋点查看
// ════════════════════════════════════════════════════════════
// 命令：
//   /telemetry stats              今日统计
//   /telemetry stats <date>       指定日期统计
//   /telemetry recent             最近 20 条
//   /telemetry errors             最近错误
//   /telemetry dates              有日志的日期
//   /telemetry track <event>      手动埋点
//   /telemetry clear <date>       清除某天日志
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  getStats,
  readEvents,
  listDates,
  track,
  captureError,
} from '../services/telemetry.ts';

export const telemetryCommand: CommandDef = {
  name: 'telemetry',
  description: '错误监控 + 事件埋点查看（本地存储）',
  aliases: ['tel'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'stats';

    // /telemetry stats
    if (sub === 'stats') {
      const date = ctx.args[1];
      const stats = getStats(date);
      const dateStr = date ?? new Date().toISOString().slice(0, 10);
      const lines = stats.topEvents.map((e) => `  ${e.event}: ${e.count} 次`);
      ctx.store?.addSystemCard(
        `埋点统计 (${dateStr})\n` +
        `总计: ${stats.total} · 错误: ${stats.errors} · 警告: ${stats.warnings} · 信息: ${stats.infos}\n\n` +
        `Top 事件:\n${lines.join('\n') || '  无'}`
      );
      return;
    }

    // /telemetry recent
    if (sub === 'recent') {
      const date = ctx.args[1];
      const events = readEvents(date).slice(-20);
      if (events.length === 0) {
        ctx.store?.addSystemCard('暂无事件');
        return;
      }
      const lines = events.map((e) => {
        const t = new Date(e.timestamp).toLocaleTimeString();
        const lv = { error: '✗', warn: '⚠', info: '·' }[e.level];
        return `  ${t} ${lv} ${e.event}${e.message ? ` · ${e.message.slice(0, 80)}` : ''}`;
      });
      ctx.store?.addSystemCard(`最近事件 (${events.length}):\n${lines.join('\n')}`);
      return;
    }

    // /telemetry errors
    if (sub === 'errors') {
      const date = ctx.args[1];
      const events = readEvents(date).filter((e) => e.level === 'error');
      if (events.length === 0) {
        ctx.store?.addSystemCard('今日无错误');
        return;
      }
      const lines = events.slice(-10).map((e) => {
        const t = new Date(e.timestamp).toLocaleTimeString();
        return `  ${t} ✗ ${e.event}\n      ${e.message}\n      ${(e.stack ?? '').split('\n')[1]?.trim() ?? ''}`;
      });
      ctx.store?.addSystemCard(`最近错误 (${events.length}):\n${lines.join('\n')}`);
      return;
    }

    // /telemetry dates
    if (sub === 'dates') {
      const dates = listDates();
      if (dates.length === 0) {
        ctx.store?.addSystemCard('暂无日志');
        return;
      }
      ctx.store?.addSystemCard(`日志日期 (${dates.length}):\n  ${dates.join('\n  ')}`);
      return;
    }

    // /telemetry track <event>
    if (sub === 'track') {
      const event = ctx.args[1];
      if (!event) {
        ctx.store?.addErrorCard('用法: /telemetry track <event> [props]');
        return;
      }
      track(event, { manual: true });
      ctx.store?.addSystemCard(`✓ 已埋点: ${event}`);
      return;
    }

    // 未知
    ctx.store?.addSystemCard(
      '错误监控 + 埋点\n\n' +
      '用法:\n' +
      '  /telemetry stats [date]       统计\n' +
      '  /telemetry recent [date]      最近事件\n' +
      '  /telemetry errors [date]      最近错误\n' +
      '  /telemetry dates              日志日期\n' +
      '  /telemetry track <event>      手动埋点\n\n' +
      '日志存储: ~/.forgemeteor/telemetry/ (本地，不上传)'
    );
  },
};
