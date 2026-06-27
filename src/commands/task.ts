// ════════════════════════════════════════════════════════════
// /task — 子 Agent 任务系统命令
// ════════════════════════════════════════════════════════════
// 命令：
//   /task list                       列出所有任务
//   /task create <title> --desc ...  创建任务
//   /task status <id>                查看任务状态
//   /task cancel <id>                取消任务
//   /task delete <id>                删除任务
//   /task clear                      清空所有任务
//   /task stats                      统计
//   /task progress <id>              进度
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  createTask,
  listTasks,
  getTask,
  updateTaskStatus,
  deleteTask,
  clearAllTasks,
  getTaskStats,
  getTaskProgress,
  listTaskProgress,
  initTaskStore,
} from '../services/tasks/taskStore.ts';

export const taskCommand: CommandDef = {
  name: 'task',
  description: '子 Agent 任务系统：创建/列表/管理并行任务',
  aliases: ['tasks'],
  handler: async (ctx: CommandContext) => {
    await initTaskStore();
    const sub = ctx.args[0] ?? 'list';

    // /task list
    if (sub === 'list' || sub === 'ls') {
      const tasks = listTasks();
      if (tasks.length === 0) {
        ctx.store?.addSystemCard('暂无任务\n用 /task create <title> --desc <描述> 创建');
        return;
      }
      const lines = tasks.map((t) => {
        const status = {
          pending: '○',
          running: '◐',
          completed: '●',
          failed: '✗',
          cancelled: '⊘',
        }[t.status];
        const cost = t.cost > 0 ? ` · ¥${t.cost.toFixed(4)}` : '';
        const parent = t.parentId ? ` (子 of ${t.parentId.slice(0, 8)})` : '';
        return `  ${status} ${t.id.slice(0, 12)} ${t.title}${cost}${parent}`;
      });
      ctx.store?.addSystemCard(`任务列表 (${tasks.length}):\n${lines.join('\n')}`);
      return;
    }

    // /task create <title> --desc <desc>
    if (sub === 'create' || sub === 'new') {
      const args = [...ctx.args.slice(1)];
      const descIdx = args.findIndex((a) => a === '--desc' || a === '-d');
      let desc = '';
      let titleArgs = args;
      if (descIdx >= 0) {
        desc = args.slice(descIdx + 1).join(' ');
        titleArgs = args.slice(0, descIdx);
      }
      const title = titleArgs.join(' ').trim();
      if (!title) {
        ctx.store?.addErrorCard('用法: /task create <title> --desc <描述>');
        return;
      }
      const task = await createTask({
        title,
        description: desc || title,
        workdir: process.cwd(),
      });
      ctx.store?.addSystemCard(
        `✓ 已创建任务\nID: ${task.id}\n标题: ${task.title}\n描述: ${desc || '(默认=标题)'}\n\n` +
        '注：任务暂不自动执行，需通过 agent 工具或 /ralph 触发'
      );
      return;
    }

    // /task status <id>
    if (sub === 'status') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /task status <id>');
        return;
      }
      const task = getTask(id);
      if (!task) {
        ctx.store?.addErrorCard(`任务不存在: ${id}`);
        return;
      }
      ctx.store?.addSystemCard(
        `任务详情\n` +
        `ID: ${task.id}\n` +
        `标题: ${task.title}\n` +
        `状态: ${task.status}\n` +
        `优先级: ${task.priority}\n` +
        `成本: ¥${task.cost.toFixed(4)}\n` +
        `工具调用: ${task.toolCalls} 次\n` +
        `消息数: ${task.context.length}\n` +
        `创建: ${new Date(task.createdAt).toLocaleString()}\n` +
        `工作目录: ${task.workdir}` +
        (task.output ? `\n\n输出:\n${task.output}` : '') +
        (task.error ? `\n\n错误:\n${task.error}` : '')
      );
      return;
    }

    // /task cancel <id>
    if (sub === 'cancel') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /task cancel <id>');
        return;
      }
      await updateTaskStatus(id, 'cancelled');
      ctx.store?.addSystemCard(`✓ 已取消任务 ${id}`);
      return;
    }

    // /task delete <id>
    if (sub === 'delete' || sub === 'rm') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /task delete <id>');
        return;
      }
      await deleteTask(id);
      ctx.store?.addSystemCard(`✓ 已删除任务 ${id}`);
      return;
    }

    // /task clear
    if (sub === 'clear') {
      await clearAllTasks();
      ctx.store?.addSystemCard('✓ 已清空所有任务');
      return;
    }

    // /task stats
    if (sub === 'stats') {
      const stats = getTaskStats();
      ctx.store?.addSystemCard(
        `任务统计\n` +
        `总计: ${stats.total}\n` +
        `待启动: ${stats.pending}\n` +
        `运行中: ${stats.running}\n` +
        `已完成: ${stats.completed}\n` +
        `失败: ${stats.failed}\n` +
        `总成本: ¥${stats.totalCost.toFixed(4)}`
      );
      return;
    }

    // /task progress
    if (sub === 'progress') {
      const progresses = listTaskProgress();
      if (progresses.length === 0) {
        ctx.store?.addSystemCard('暂无任务进度');
        return;
      }
      const lines = progresses.map((p) => {
        const sec = (p.duration / 1000).toFixed(1);
        return `  ${p.taskId.slice(0, 12)} ${p.title} · ${p.status} · ${sec}s · ¥${p.cost.toFixed(4)}`;
      });
      ctx.store?.addSystemCard(`任务进度:\n${lines.join('\n')}`);
      return;
    }

    // 未知
    ctx.store?.addSystemCard(
      '子 Agent 任务系统\n\n' +
      '用法:\n' +
      '  /task list                       列出所有任务\n' +
      '  /task create <title> --desc ...  创建任务\n' +
      '  /task status <id>                查看状态\n' +
      '  /task cancel <id>                取消\n' +
      '  /task delete <id>                删除\n' +
      '  /task clear                      清空\n' +
      '  /task stats                      统计\n' +
      '  /task progress                   进度\n\n' +
      '每个任务有独立上下文、独立成本统计，可并行执行'
    );
  },
};
