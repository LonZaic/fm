// ════════════════════════════════════════════════════════════
// services/tasks/taskRunner.ts — 子 Agent 执行器
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code：每个 Task 在独立上下文里执行
//   - 独立 message 历史（不污染主 agent）
//   - 独立成本统计
//   - 可并行（多个 task 同时跑）
//   - 完成后把 output 回填给父任务的 context
//
// 执行方式：调用 streamChat，传入 task 的 context 作为 messages
// 工具调用走主 agent 的工具系统（简化，不重新实现工具）
// ════════════════════════════════════════════════════════════
import { updateTaskStatus, appendTaskMessage, addTaskCost, getTask } from './taskStore.ts';
import type { Task, TaskMessage } from './types.ts';
import { recordTurn, calculateTurnCost } from '../costTracker.ts';

export interface TaskRunnerOptions {
  /** 调用 LLM 的函数（注入，避免循环依赖） */
  streamChat: (params: {
    messages: Array<{ role: string; content: string }>;
    model: string;
    onToken?: (token: string) => void;
    onToolUse?: (toolName: string, input: any) => Promise<any>;
  }) => Promise<{
    content: string;
    usage?: { inputTokens: number; outputTokens: number };
  }>;
  /** 模型名 */
  model: string;
  /** 工具调用回调（可选） */
  onToolUse?: (toolName: string, input: any) => Promise<any>;
  /** 最大轮数（防烧钱） */
  maxTurns?: number;
  /** 进度回调 */
  onProgress?: (taskId: string, message: string) => void;
}

/** 执行单个任务 */
export async function runTask(
  taskId: string,
  opts: TaskRunnerOptions,
): Promise<string> {
  const task = getTask(taskId);
  if (!task) throw new Error(`任务不存在: ${taskId}`);
  if (task.status === 'running') throw new Error(`任务已在运行: ${taskId}`);

  const maxTurns = opts.maxTurns ?? 10;
  await updateTaskStatus(taskId, 'running');

  // 初始化上下文：注入任务描述
  if (task.context.length === 0) {
    const initMsg: TaskMessage = {
      role: 'user',
      content: `# 任务: ${task.title}\n\n${task.description}\n\n工作目录: ${task.workdir}\n\n请开始执行任务，完成后用一行总结输出。`,
      timestamp: Date.now(),
    };
    await appendTaskMessage(taskId, initMsg);
  }

  let turnCount = 0;
  let finalOutput = '';

  try {
    while (turnCount < maxTurns) {
      turnCount++;
      opts.onProgress?.(taskId, `第 ${turnCount} 轮`);

      // 取最新任务状态（context 可能被工具回调更新）
      const current = getTask(taskId);
      if (!current) throw new Error('任务消失');
      if (current.status === 'cancelled') {
        return '[已取消]';
      }

      // 调用 LLM
      const messages = current.context.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const result = await opts.streamChat({
        messages,
        model: opts.model,
        onToken: (token) => {
          opts.onProgress?.(taskId, token);
        },
        onToolUse: opts.onToolUse,
      });

      // 累加成本
      if (result.usage) {
        const turnCost = calculateTurnCost(opts.model, result.usage);
        await addTaskCost(taskId, turnCost, 1);
        recordTurn(opts.model, result.usage);
      }

      // 追加 assistant 消息
      await appendTaskMessage(taskId, {
        role: 'assistant',
        content: result.content,
        timestamp: Date.now(),
      });

      finalOutput = result.content;

      // 简单判断完成：assistant 没有再调工具就结束
      // 真实实现要看 result 里的 tool_use，这里简化
      break;
    }

    await updateTaskStatus(taskId, 'completed', { output: finalOutput });
    return finalOutput;
  } catch (e: any) {
    const errMsg = e?.message || String(e);
    await updateTaskStatus(taskId, 'failed', { error: errMsg });
    throw e;
  }
}

/** 并行执行多个任务 */
export async function runTasksParallel(
  taskIds: string[],
  opts: TaskRunnerOptions,
): Promise<Map<string, string | Error>> {
  const results = new Map<string, string | Error>();
  const promises = taskIds.map(async (id) => {
    try {
      const output = await runTask(id, opts);
      results.set(id, output);
    } catch (e) {
      results.set(id, e as Error);
    }
  });
  await Promise.all(promises);
  return results;
}

/** 取消任务 */
export async function cancelTask(taskId: string): Promise<void> {
  await updateTaskStatus(taskId, 'cancelled');
}

/** 等待任务完成（轮询） */
export async function waitForTask(taskId: string, timeoutMs = 300_000): Promise<Task> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const task = getTask(taskId);
    if (!task) throw new Error(`任务不存在: ${taskId}`);
    if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
      return task;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`任务超时: ${taskId}`);
}
