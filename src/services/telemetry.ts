// ════════════════════════════════════════════════════════════
// services/telemetry.ts — 错误监控 + 事件埋点
// ════════════════════════════════════════════════════════════
// 借鉴 Sentry/PostHog 的轻量实现：
//   - 全局 process.on('uncaughtException' / 'unhandledRejection')
//   - captureError(err, context) 主动上报
//   - track(event, props) 事件埋点
//   - 持久化到 .forgemeteor/telemetry/（不外发，本地分析）
//   - /telemetry 命令查看
//
// 设计原则：
//   1. 本地存储，不上传（隐私优先）
//   2. 失败不能阻塞主流程（fire-and-forget）
//   3. 文件按天滚动
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, appendFileSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

const TELEMETRY_DIR = join(homedir(), '.forgemeteor', 'telemetry');

export type TelemetryLevel = 'error' | 'warn' | 'info';

export interface TelemetryEvent {
  /** 时间戳 */
  timestamp: number;
  /** 级别 */
  level: TelemetryLevel;
  /** 事件名 */
  event: string;
  /** 错误信息（如有） */
  message?: string;
  /** 错误堆栈 */
  stack?: string;
  /** 上下文属性 */
  props?: Record<string, any>;
}

/** 初始化：注册全局错误捕获 */
export function initTelemetry(): void {
  if (!existsSync(TELEMETRY_DIR)) {
    try {
      mkdirSync(TELEMETRY_DIR, { recursive: true });
    } catch {
      return;
    }
  }

  process.on('uncaughtException', (err) => {
    captureError(err, { event: 'uncaughtException' });
    // 不退出进程，让 ink 继续（但要让用户看到）
    process.stderr.write(`[致命错误] ${err.message}\n`);
  });

  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    captureError(err, { event: 'unhandledRejection' });
  });
}

/** 上报错误 */
export function captureError(
  err: Error | string,
  context?: { event?: string; props?: Record<string, any> },
): void {
  const e = typeof err === 'string' ? new Error(err) : err;
  const event: TelemetryEvent = {
    timestamp: Date.now(),
    level: 'error',
    event: context?.event ?? 'error',
    message: e.message,
    stack: e.stack,
    props: context?.props,
  };
  writeEvent(event);
}

/** 主动埋点 */
export function track(
  event: string,
  props?: Record<string, any>,
  level: TelemetryLevel = 'info',
): void {
  const e: TelemetryEvent = {
    timestamp: Date.now(),
    level,
    event,
    props,
  };
  writeEvent(e);
}

/** 写入事件到当天日志文件 */
function writeEvent(event: TelemetryEvent): void {
  try {
    if (!existsSync(TELEMETRY_DIR)) {
      mkdirSync(TELEMETRY_DIR, { recursive: true });
    }
    const date = new Date(event.timestamp).toISOString().slice(0, 10);
    const file = join(TELEMETRY_DIR, `${date}.jsonl`);
    appendFileSync(file, JSON.stringify(event) + '\n', 'utf-8');
  } catch {
    // 静默失败，不能让埋点阻塞主流程
  }
}

// ─── 查询 ─────────────────────────────────────────────────

/** 读取某天的事件 */
export function readEvents(date?: string): TelemetryEvent[] {
  const targetDate = date ?? new Date().toISOString().slice(0, 10);
  const file = join(TELEMETRY_DIR, `${targetDate}.jsonl`);
  if (!existsSync(file)) return [];
  try {
    const raw = readFileSync(file, 'utf-8');
    return raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as TelemetryEvent);
  } catch {
    return [];
  }
}

/** 统计某天事件 */
export function getStats(date?: string): {
  total: number;
  errors: number;
  warnings: number;
  infos: number;
  topEvents: Array<{ event: string; count: number }>;
} {
  const events = readEvents(date);
  const errors = events.filter((e) => e.level === 'error').length;
  const warnings = events.filter((e) => e.level === 'warn').length;
  const infos = events.filter((e) => e.level === 'info').length;

  const eventCounts = new Map<string, number>();
  for (const e of events) {
    eventCounts.set(e.event, (eventCounts.get(e.event) ?? 0) + 1);
  }
  const topEvents = Array.from(eventCounts.entries())
    .map(([event, count]) => ({ event, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return { total: events.length, errors, warnings, infos, topEvents };
}

/** 列出有日志的日期 */
export function listDates(): string[] {
  if (!existsSync(TELEMETRY_DIR)) return [];
  const { readdirSync } = require('fs');
  return readdirSync(TELEMETRY_DIR)
    .filter((f: string) => f.endsWith('.jsonl'))
    .map((f: string) => f.replace('.jsonl', ''))
    .sort()
    .reverse();
}
