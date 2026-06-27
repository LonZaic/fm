// ════════════════════════════════════════════════════════════
// services/sleepService.ts — AI 等待/休眠机制
// ────────────────────────────────────────────────────────────
// 解决问题: AI 检测/监控任务一直循环浪费 token
//
// 机制:
//   1. AI 调用 wait_for_duration(seconds) → 进入睡眠
//   2. 睡眠期间用户仍可发消息（不阻塞主循环）
//   3. 时间到 → 自动唤醒 AI，注入 "[fm-cli] 已等待 N 秒，继续"
//   4. AI 也可 wait_for_command(cmd) → 后台跑命令，完成自动唤醒
//   5. AI 也可 wait_for_file(path) → 等文件出现/变化
//   6. monitor 工具 → tail 日志流式输出
//
// 唤醒通过 process.emit('fm:wakeup', { reason, ... }) 触发
// App.tsx 监听后注入消息
// ════════════════════════════════════════════════════════════
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, statSync, watchFile, unwatchFile, openSync, readSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkErrorAndWake } from './predictiveSleep.js';

export interface WakeupEvent {
  reason: 'timer' | 'command' | 'file' | 'monitor';
  message: string;
  data?: any;
}

export interface SleepHandle {
  id: string;
  kind: 'timer' | 'command' | 'file';
  startedAt: number;
  cancel: () => void;
}

const activeSleeps = new Map<string, SleepHandle>();

/** AI 睡眠状态：true 时表示 AI 在等待，用户消息可继续 */
let aiSleeping = false;
const sleepListeners = new Set<(e: WakeupEvent) => void>();

export function isAiSleeping(): boolean {
  return aiSleeping;
}

export function setAiSleeping(v: boolean): void {
  aiSleeping = v;
}

export function onWakeup(fn: (e: WakeupEvent) => void): () => void {
  sleepListeners.add(fn);
  return () => sleepListeners.delete(fn);
}

function emitWakeup(e: WakeupEvent): void {
  aiSleeping = false;
  for (const fn of sleepListeners) {
    try { fn(e); } catch {}
  }
  // 也通过 process 事件触发（App.tsx 监听）
  process.emit('fm:wakeup' as any, e);
}

// ─── 1. 定时唤醒 ────────────────────────────────────────────
export function waitForDuration(seconds: number, reason = '定时唤醒'): SleepHandle {
  const id = `timer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  aiSleeping = true;

  const timer = setTimeout(() => {
    activeSleeps.delete(id);
    emitWakeup({
      reason: 'timer',
      message: `[fm-cli 等待] 已等待 ${seconds} 秒，继续。原因: ${reason}`,
    });
  }, Math.max(1, seconds) * 1000);

  const handle: SleepHandle = {
    id, kind: 'timer', startedAt: Date.now(),
    cancel: () => {
      clearTimeout(timer);
      activeSleeps.delete(id);
      aiSleeping = false;
    },
  };
  activeSleeps.set(id, handle);
  return handle;
}

// ─── 2. 后台命令完成自动唤醒 ────────────────────────────────
export function waitForCommand(
  command: string,
  cwd: string = process.cwd(),
  timeoutSec = 600,
): SleepHandle {
  const id = `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  aiSleeping = true;

  const child: ChildProcess = spawn(command, {
    cwd,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (d) => { stdout += d.toString(); });
  child.stderr?.on('data', (d) => { stderr += d.toString(); });

  const timeout = setTimeout(() => {
    try { child.kill('SIGTERM'); } catch {}
    activeSleeps.delete(id);
    emitWakeup({
      reason: 'command',
      message: `[fm-cli 等待] 命令超时 (${timeoutSec}s): ${command}\nstdout: ${stdout.slice(-500)}`,
      data: { command, stdout, stderr, timeout: true },
    });
  }, timeoutSec * 1000);

  child.on('close', (code) => {
    clearTimeout(timeout);
    if (!activeSleeps.has(id)) return; // 已被取消
    activeSleeps.delete(id);
    emitWakeup({
      reason: 'command',
      message: `[fm-cli 等待] 命令完成 (exit ${code}): ${command}\n\nstdout:\n${stdout.slice(-1500)}${stderr ? `\n\nstderr:\n${stderr.slice(-500)}` : ''}`,
      data: { command, exitCode: code, stdout, stderr },
    });
  });

  child.on('error', (err) => {
    clearTimeout(timeout);
    if (!activeSleeps.has(id)) return;
    activeSleeps.delete(id);
    emitWakeup({
      reason: 'command',
      message: `[fm-cli 等待] 命令启动失败: ${err.message}`,
      data: { command, error: err.message },
    });
  });

  const handle: SleepHandle = {
    id, kind: 'command', startedAt: Date.now(),
    cancel: () => {
      clearTimeout(timeout);
      try { child.kill('SIGTERM'); } catch {}
      activeSleeps.delete(id);
      aiSleeping = false;
    },
  };
  activeSleeps.set(id, handle);
  return handle;
}

// ─── 3. 等待文件出现/变化 ────────────────────────────────────
export function waitForFile(
  filePath: string,
  mode: 'exists' | 'change' = 'exists',
  timeoutSec = 300,
): SleepHandle {
  const id = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const absPath = resolve(filePath);
  aiSleeping = true;

  // 已经存在
  if (mode === 'exists' && existsSync(absPath)) {
    aiSleeping = false;
    emitWakeup({
      reason: 'file',
      message: `[fm-cli 等待] 文件已存在: ${absPath}`,
    });
    const h: SleepHandle = {
      id, kind: 'file', startedAt: Date.now(),
      cancel: () => {},
    };
    return h;
  }

  const timeout = setTimeout(() => {
    unwatchFile(absPath);
    activeSleeps.delete(id);
    emitWakeup({
      reason: 'file',
      message: `[fm-cli 等待] 等待文件超时 (${timeoutSec}s): ${absPath}`,
    });
  }, timeoutSec * 1000);

  watchFile(absPath, { interval: 1000 }, (curr) => {
    if (mode === 'exists' && curr.size >= 0) {
      clearTimeout(timeout);
      unwatchFile(absPath);
      if (!activeSleeps.has(id)) return;
      activeSleeps.delete(id);
      emitWakeup({
        reason: 'file',
        message: `[fm-cli 等待] 文件已出现: ${absPath}`,
        data: { path: absPath, size: curr.size },
      });
    }
  });

  const handle: SleepHandle = {
    id, kind: 'file', startedAt: Date.now(),
    cancel: () => {
      clearTimeout(timeout);
      unwatchFile(absPath);
      activeSleeps.delete(id);
      aiSleeping = false;
    },
  };
  activeSleeps.set(id, handle);
  return handle;
}

// ─── 4. Monitor: 流式监控（tail 日志等） ─────────────────────
export interface MonitorHandle {
  id: string;
  path: string;
  stop: () => void;
}

const activeMonitors = new Map<string, MonitorHandle>();
const monitorListeners = new Set<(id: string, line: string) => void>();

export function onMonitorLine(fn: (id: string, line: string) => void): () => void {
  monitorListeners.add(fn);
  return () => monitorListeners.delete(fn);
}

export function startMonitor(
  path: string,
  mode: 'tail' | 'command' = 'tail',
  command?: string,
): MonitorHandle {
  const id = `mon-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const absPath = resolve(path);

  if (mode === 'tail') {
    // ⚡ 真正的 tail -f：记录文件位置，只读新增内容
    let lastSize = 0;
    try {
      lastSize = statSync(absPath).size;
    } catch {
      lastSize = 0;  // 文件还不存在，等出现
    }
    const lastSizeRef = { value: lastSize };

    // 用 watchFile 兼容性最好（Windows/Linux/Mac 都支持）
    watchFile(absPath, { interval: 500 }, (curr, prev) => {
      if (curr.size > lastSizeRef.value) {
        // ⚡ 读取新增内容（真正的 tail -f）
        try {
          const fd = openSync(absPath, 'r');
          const readSize = Math.min(curr.size - lastSizeRef.value, 16384);  // 单次最多 16KB
          const buf = Buffer.alloc(readSize);
          readSync(fd, buf, 0, readSize, lastSizeRef.value);
          closeSync(fd);
          const newContent = buf.toString('utf-8');
          lastSizeRef.value = curr.size;

          // 错误自唤醒检测
          const hasError = checkErrorAndWake(newContent);

          // 把新增内容（按行）推给监听器
          const lines = newContent.split('\n').filter(Boolean);
          for (const line of lines) {
            for (const fn of monitorListeners) {
              try { fn(id, hasError && /error|fail|exception/i.test(line) ? `⚠️ ${line}` : line); } catch {}
            }
          }
          // 错误 → 立即触发唤醒事件
          if (hasError) {
            process.emit('fm:wakeup' as any, { reason: `监控检测到错误: ${absPath}`, error: newContent.slice(0, 200) });
          }
        } catch {
          // 读文件失败，通知大小变化
          for (const fn of monitorListeners) {
            try { fn(id, `[monitor] ${absPath} 增长 +${curr.size - lastSizeRef.value} 字节`); } catch {}
          }
          lastSizeRef.value = curr.size;
        }
      } else if (curr.size < lastSizeRef.value) {
        // 文件被截断/重建 → 重置位置
        lastSizeRef.value = curr.size;
      }
    });
  } else if (mode === 'command' && command) {
    const child = spawn(command, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.on('data', (d) => {
      const lines = d.toString().split('\n').filter(Boolean);
      for (const line of lines) {
        for (const fn of monitorListeners) {
          try { fn(id, line); } catch {}
        }
      }
    });
    const handle: MonitorHandle = {
      id, path: absPath,
      stop: () => { try { child.kill(); } catch {} },
    };
    activeMonitors.set(id, handle);
    return handle;
  }

  const handle: MonitorHandle = {
    id, path: absPath,
    stop: () => {
      unwatchFile(absPath);
      activeMonitors.delete(id);
    },
  };
  activeMonitors.set(id, handle);
  return handle;
}

export function stopMonitor(id: string): boolean {
  const m = activeMonitors.get(id);
  if (!m) return false;
  m.stop();
  activeMonitors.delete(id);
  return true;
}

export function listActiveMonitors(): MonitorHandle[] {
  return Array.from(activeMonitors.values());
}

// ─── 5. 取消所有等待 ────────────────────────────────────────
export function cancelAllSleeps(): number {
  let n = 0;
  for (const [, h] of activeSleeps) {
    try { h.cancel(); n++; } catch {}
  }
  activeSleeps.clear();
  aiSleeping = false;
  return n;
}

export function listActiveSleeps(): SleepHandle[] {
  return Array.from(activeSleeps.values());
}

// ─── 6. Cron 定时任务（持久化） ─────────────────────────────
import { readFileSync as fsRead, writeFileSync as fsWrite, mkdirSync as fsMkdir } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export interface CronJob {
  id: string;
  name: string;
  schedule: {
    type: 'interval' | 'once';
    seconds?: number;     // interval 模式: 每 N 秒
    at?: number;          // once 模式: 时间戳
  };
  message: string;        // 唤醒时注入的消息
  createdAt: number;
  enabled: boolean;
  lastRun?: number;
  runCount: number;
}

const cronPath = (): string => join(homedir(), '.fm-cli', 'crons.json');
const activeCronTimers = new Map<string, NodeJS.Timeout>();

function loadCrons(): CronJob[] {
  try {
    const p = cronPath();
    if (!existsSync(p)) return [];
    return JSON.parse(fsRead(p, 'utf-8'));
  } catch { return []; }
}

function saveCrons(jobs: CronJob[]): void {
  const dir = join(homedir(), '.fm-cli');
  if (!existsSync(dir)) fsMkdir(dir, { recursive: true });
  fsWrite(cronPath(), JSON.stringify(jobs, null, 2), 'utf-8');
}

export function createCron(
  name: string,
  schedule: CronJob['schedule'],
  message: string,
): CronJob {
  const job: CronJob = {
    id: `cron-${Date.now().toString(36)}`,
    name,
    schedule,
    message,
    createdAt: Date.now(),
    enabled: true,
    runCount: 0,
  };
  const jobs = loadCrons();
  jobs.push(job);
  saveCrons(jobs);
  scheduleCron(job);
  return job;
}

export function deleteCron(id: string): boolean {
  const jobs = loadCrons().filter(j => j.id !== id);
  saveCrons(jobs);
  const t = activeCronTimers.get(id);
  if (t) { clearTimeout(t); activeCronTimers.delete(id); }
  return true;
}

export function listCrons(): CronJob[] {
  return loadCrons();
}

export function scheduleCron(job: CronJob): void {
  if (!job.enabled) return;
  const fire = () => {
    emitWakeup({
      reason: 'timer',
      message: `[fm-cli 定时任务] ${job.name}\n${job.message}`,
      data: { cronId: job.id, cronName: job.name },
    });
    // 更新运行计数
    const jobs = loadCrons();
    const j = jobs.find(x => x.id === job.id);
    if (j) {
      j.lastRun = Date.now();
      j.runCount += 1;
      saveCrons(jobs);
    }
    // interval 模式 → 重新调度
    if (job.schedule.type === 'interval' && job.schedule.seconds) {
      const t = setTimeout(fire, job.schedule.seconds * 1000);
      activeCronTimers.set(job.id, t);
    }
  };

  if (job.schedule.type === 'interval' && job.schedule.seconds) {
    const t = setTimeout(fire, job.schedule.seconds * 1000);
    activeCronTimers.set(job.id, t);
  } else if (job.schedule.type === 'once' && job.schedule.at) {
    const delay = Math.max(0, job.schedule.at - Date.now());
    const t = setTimeout(fire, delay);
    activeCronTimers.set(job.id, t);
  }
}

// 💰 initCrons 已移除：启动时自动恢复持久化 cron 会在后台默默调 API 烧钱
// 用户曾经让 AI 创建过 cron 却忘了删，每次启动都自动恢复 → 触发 → 调 API → 烧钱
// 改为：App.tsx 启动时只 listCrons() 显示列表 + 提示，用户用 /cron resume <id|all> 显式恢复
