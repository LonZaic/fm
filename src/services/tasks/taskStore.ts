// ════════════════════════════════════════════════════════════
// services/tasks/taskStore.ts — 任务存储 + 事件订阅
// ════════════════════════════════════════════════════════════
// 内存为主，文件持久化（.forgemeteor/tasks.json）
// 支持订阅变化（useSyncExternalStore 友好）
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import type { Task, TaskMessage, TaskPriority, TaskProgress, TaskStatus } from './types.ts';

const TASKS_DIR = join(process.cwd(), '.forgemeteor');
const TASKS_FILE = join(TASKS_DIR, 'tasks.json');

// ─── 内存存储 ─────────────────────────────────────────────
let tasks = new Map<string, Task>();
let initialized = false;
const subscribers = new Set<() => void>();

/** 通知所有订阅者 */
function notify(): void {
  for (const cb of subscribers) {
    try { cb(); } catch {}
  }
}

/** 订阅任务变化（用于 useSyncExternalStore） */
export function subscribeTasks(cb: () => void): () => void {
  subscribers.add(cb);
  return () => subscribers.delete(cb);
}

/** 获取当前所有任务的快照（用于 useSyncExternalStore getSnapshot） */
export function getTasksSnapshot(): Task[] {
  return Array.from(tasks.values());
}

/** 初始化：从文件加载 */
export async function initTaskStore(): Promise<void> {
  if (initialized) return;
  initialized = true;
  await loadFromDisk();
}

/** 从磁盘加载 */
async function loadFromDisk(): Promise<void> {
  try {
    if (!existsSync(TASKS_FILE)) return;
    const raw = await readFile(TASKS_FILE, 'utf-8');
    const data = JSON.parse(raw) as Task[];
    tasks = new Map(data.map((t) => [t.id, t]));
  } catch {
    // 损坏文件，重置
    tasks = new Map();
  }
}

/** 持久化到磁盘 */
async function saveToDisk(): Promise<void> {
  try {
    if (!existsSync(TASKS_DIR)) {
      mkdirSync(TASKS_DIR, { recursive: true });
    }
    const data = Array.from(tasks.values());
    await writeFile(TASKS_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // 写盘失败不阻塞
  }
}

// ─── CRUD ─────────────────────────────────────────────────

/** 创建任务 */
export async function createTask(params: {
  title: string;
  description: string;
  workdir: string;
  priority?: TaskPriority;
  parentId?: string | null;
  tags?: string[];
}): Promise<Task> {
  await initTaskStore();
  const now = Date.now();
  const task: Task = {
    id: `t-${now.toString(36)}`,
    title: params.title,
    description: params.description,
    status: 'pending',
    priority: params.priority ?? 'medium',
    parentId: params.parentId ?? null,
    childIds: [],
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    completedAt: null,
    workdir: params.workdir,
    context: [],
    cost: 0,
    toolCalls: 0,
    output: null,
    error: null,
    tags: params.tags ?? [],
  };
  tasks.set(task.id, task);

  // 关联到父任务
  if (task.parentId) {
    const parent = tasks.get(task.parentId);
    if (parent) {
      parent.childIds.push(task.id);
      parent.updatedAt = now;
    }
  }

  await saveToDisk();
  notify();
  return task;
}

/** 获取任务 */
export function getTask(id: string): Task | undefined {
  return tasks.get(id);
}

/** 获取所有任务 */
export function listTasks(filter?: {
  status?: TaskStatus;
  parentId?: string | null;
}): Task[] {
  let list = Array.from(tasks.values());
  if (filter?.status) {
    list = list.filter((t) => t.status === filter.status);
  }
  if (filter?.parentId !== undefined) {
    list = list.filter((t) => t.parentId === filter.parentId);
  }
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

/** 更新任务状态 */
export async function updateTaskStatus(
  id: string,
  status: TaskStatus,
  extra?: { output?: string; error?: string },
): Promise<void> {
  const task = tasks.get(id);
  if (!task) return;
  const now = Date.now();
  task.status = status;
  task.updatedAt = now;
  if (status === 'running' && task.startedAt === null) {
    task.startedAt = now;
  }
  if (status === 'completed' || status === 'failed' || status === 'cancelled') {
    task.completedAt = now;
  }
  if (extra?.output !== undefined) task.output = extra.output;
  if (extra?.error !== undefined) task.error = extra.error;
  await saveToDisk();
  notify();
}

/** 追加消息到任务上下文 */
export async function appendTaskMessage(
  id: string,
  message: TaskMessage,
): Promise<void> {
  const task = tasks.get(id);
  if (!task) return;
  task.context.push(message);
  task.updatedAt = Date.now();
  await saveToDisk();
  notify();
}

/** 累加任务成本 */
export async function addTaskCost(id: string, cost: number, toolCalls = 0): Promise<void> {
  const task = tasks.get(id);
  if (!task) return;
  task.cost += cost;
  task.toolCalls += toolCalls;
  task.updatedAt = Date.now();
  await saveToDisk();
}

/** 删除任务 */
export async function deleteTask(id: string): Promise<void> {
  const task = tasks.get(id);
  if (!task) return;
  // 删除子任务
  for (const childId of task.childIds) {
    await deleteTask(childId);
  }
  // 从父任务移除引用
  if (task.parentId) {
    const parent = tasks.get(task.parentId);
    if (parent) {
      parent.childIds = parent.childIds.filter((c) => c !== id);
    }
  }
  tasks.delete(id);
  await saveToDisk();
  notify();
}

/** 清空所有任务 */
export async function clearAllTasks(): Promise<void> {
  tasks.clear();
  await saveToDisk();
  notify();
}

// ─── 查询 ─────────────────────────────────────────────────

/** 任务进度（用于 UI） */
export function getTaskProgress(id: string): TaskProgress | null {
  const t = tasks.get(id);
  if (!t) return null;
  const now = Date.now();
  const duration = (t.completedAt ?? now) - (t.startedAt ?? t.createdAt);
  return {
    taskId: t.id,
    title: t.title,
    status: t.status,
    cost: t.cost,
    toolCalls: t.toolCalls,
    messageCount: t.context.length,
    duration,
  };
}

/** 所有任务进度 */
export function listTaskProgress(): TaskProgress[] {
  return Array.from(tasks.keys()).map((id) => getTaskProgress(id)!).filter(Boolean);
}

/** 统计 */
export function getTaskStats(): {
  total: number;
  pending: number;
  running: number;
  completed: number;
  failed: number;
  totalCost: number;
} {
  const list = Array.from(tasks.values());
  return {
    total: list.length,
    pending: list.filter((t) => t.status === 'pending').length,
    running: list.filter((t) => t.status === 'running').length,
    completed: list.filter((t) => t.status === 'completed').length,
    failed: list.filter((t) => t.status === 'failed').length,
    totalCost: list.reduce((sum, t) => sum + t.cost, 0),
  };
}
