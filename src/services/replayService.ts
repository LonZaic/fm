// ════════════════════════════════════════════════════════════
// services/replayService.ts — 会话录制 + 回放
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code replay.ts：
//   - 录制：每轮 user/assistant/tool 消息追加到 recording
//   - 回放：按时间戳逐条重现，可调速（1x/2x/4x/即时）
//   - 持久化到 .forgemeteor/replays/{sessionId}.json
//
// 用途：
//   1. 复盘：看 AI 之前是怎么一步步做的
//   2. 调试：复现 bug 时的对话流
//   3. 演示：把会话录成可回放的"录像"
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync } from 'fs';
import { readFile, writeFile, readdir } from 'fs/promises';
import { join } from 'path';

const REPLAYS_DIR = join(process.cwd(), '.forgemeteor', 'replays');

export interface ReplayEvent {
  /** 事件类型 */
  type: 'user_message' | 'assistant_token' | 'assistant_message' | 'tool_call' | 'tool_result' | 'system' | 'error';
  /** 时间戳（录制时的相对毫秒，从 0 开始） */
  timestamp: number;
  /** 内容 */
  content: string;
  /** 元数据（如工具名、模型名等） */
  meta?: Record<string, any>;
}

export interface ReplayRecording {
  /** 会话 ID */
  sessionId: string;
  /** 录制开始时间（绝对时间戳） */
  startedAt: number;
  /** 录制结束时间 */
  endedAt: number | null;
  /** 事件列表（按 timestamp 排序） */
  events: ReplayEvent[];
  /** 元信息 */
  meta: {
    model?: string;
    workdir?: string;
    turnCount: number;
    totalCost: number;
  };
}

// ─── 录制 ─────────────────────────────────────────────────

let currentRecording: ReplayRecording | null = null;
let recordingStartTime = 0;

/** 开始录制 */
export function startRecording(sessionId: string, meta?: { model?: string; workdir?: string }): void {
  recordingStartTime = Date.now();
  currentRecording = {
    sessionId,
    startedAt: recordingStartTime,
    endedAt: null,
    events: [],
    meta: {
      model: meta?.model,
      workdir: meta?.workdir ?? process.cwd(),
      turnCount: 0,
      totalCost: 0,
    },
  };
}

/** 记录一个事件 */
export function recordEvent(
  type: ReplayEvent['type'],
  content: string,
  meta?: Record<string, any>,
): void {
  if (!currentRecording) return;
  const timestamp = Date.now() - recordingStartTime;
  currentRecording.events.push({ type, timestamp, content, meta });
  if (type === 'user_message') {
    currentRecording.meta.turnCount++;
  }
}

/** 结束录制并保存 */
export async function stopRecording(): Promise<ReplayRecording | null> {
  if (!currentRecording) return null;
  currentRecording.endedAt = Date.now();
  const recording = currentRecording;
  currentRecording = null;

  // 持久化
  if (!existsSync(REPLAYS_DIR)) {
    mkdirSync(REPLAYS_DIR, { recursive: true });
  }
  const filePath = join(REPLAYS_DIR, `${recording.sessionId}.json`);
  await writeFile(filePath, JSON.stringify(recording, null, 2), 'utf-8');

  return recording;
}

/** 当前是否在录制 */
export function isRecording(): boolean {
  return currentRecording !== null;
}

/** 获取当前录制（只读） */
export function getCurrentRecording(): ReplayRecording | null {
  return currentRecording;
}

// ─── 回放 ─────────────────────────────────────────────────

export type ReplaySpeed = 0.5 | 1 | 2 | 4 | 0;  // 0 = 即时

export interface PlaybackOptions {
  speed: ReplaySpeed;
  /** 每个事件的回调 */
  onEvent: (event: ReplayEvent) => void;
  /** 完成回调 */
  onComplete?: () => void;
  /** 中断信号 */
  shouldStop?: () => boolean;
}

/** 加载录像 */
export async function loadRecording(sessionId: string): Promise<ReplayRecording | null> {
  const filePath = join(REPLAYS_DIR, `${sessionId}.json`);
  if (!existsSync(filePath)) return null;
  try {
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw) as ReplayRecording;
  } catch {
    return null;
  }
}

/** 列出所有录像 */
export async function listRecordings(): Promise<Array<{ sessionId: string; startedAt: number; turnCount: number; eventCount: number }>> {
  if (!existsSync(REPLAYS_DIR)) return [];
  let files: string[];
  try {
    files = await readdir(REPLAYS_DIR);
  } catch {
    return [];
  }
  const result = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const raw = await readFile(join(REPLAYS_DIR, f), 'utf-8');
      const r = JSON.parse(raw) as ReplayRecording;
      result.push({
        sessionId: r.sessionId,
        startedAt: r.startedAt,
        turnCount: r.meta.turnCount,
        eventCount: r.events.length,
      });
    } catch {}
  }
  return result.sort((a, b) => b.startedAt - a.startedAt);
}

/** 删除录像 */
export async function deleteRecording(sessionId: string): Promise<boolean> {
  const filePath = join(REPLAYS_DIR, `${sessionId}.json`);
  if (!existsSync(filePath)) return false;
  try {
    const { unlink } = await import('fs/promises');
    await unlink(filePath);
    return true;
  } catch {
    return false;
  }
}

/** 按速度回放录像 */
export async function playRecording(
  recording: ReplayRecording,
  opts: PlaybackOptions,
): Promise<void> {
  if (opts.speed === 0) {
    // 即时回放：不等时间
    for (const event of recording.events) {
      if (opts.shouldStop?.()) return;
      opts.onEvent(event);
    }
    opts.onComplete?.();
    return;
  }

  const delayMultiplier = 1 / opts.speed;
  let lastTimestamp = 0;

  for (const event of recording.events) {
    if (opts.shouldStop?.()) return;
    // 等待到事件发生时间
    const waitMs = Math.max(0, (event.timestamp - lastTimestamp) * delayMultiplier);
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 2000)));  // 单次最多等 2s
    }
    opts.onEvent(event);
    lastTimestamp = event.timestamp;
  }

  opts.onComplete?.();
}

/** 获取录像摘要 */
export function getRecordingSummary(recording: ReplayRecording): string {
  const duration = (recording.endedAt ?? recording.startedAt) - recording.startedAt;
  const sec = (duration / 1000).toFixed(1);
  const userMsgs = recording.events.filter((e) => e.type === 'user_message').length;
  const aiMsgs = recording.events.filter((e) => e.type === 'assistant_message').length;
  const toolCalls = recording.events.filter((e) => e.type === 'tool_call').length;
  return `会话 ${recording.sessionId}\n时长: ${sec}s · 用户消息: ${userMsgs} · AI回复: ${aiMsgs} · 工具调用: ${toolCalls}`;
}
