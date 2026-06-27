// ============================================================
// cc/task_store.ts — 任务管理的共享状态
// ============================================================
export interface TaskItem {
  id: string
  title: string
  description: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed'
  priority: 'high' | 'medium' | 'low'
  createdAt: number
  updatedAt: number
  output?: string
}

const tasks = new Map<string, TaskItem>()
const taskListeners = new Set<(tasks: TaskItem[]) => void>()

export function notifyTaskListeners(): void {
  const list = Array.from(tasks.values())
  for (const fn of taskListeners) {
    try { fn(list) } catch {}
  }
}

export function onTaskChange(fn: (tasks: TaskItem[]) => void): () => void {
  taskListeners.add(fn)
  return () => taskListeners.delete(fn)
}

export function getTask(id: string): TaskItem | undefined {
  return tasks.get(id)
}

export function setTask(id: string, item: TaskItem): void {
  tasks.set(id, item)
  notifyTaskListeners()
}

export function deleteTask(id: string): boolean {
  const had = tasks.delete(id)
  if (had) notifyTaskListeners()
  return had
}

export function listAllTasks(): TaskItem[] {
  return Array.from(tasks.values())
}

export function newTaskId(): string {
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
}
