// ════════════════════════════════════════════════════════════
// /workspace — main/branch/worktree/thread 多模式管理
// ────────────────────────────────────────────────────────────
// /workspace              查看当前模式
// /workspace main         切到主线模式（受保护）
// /workspace branch <name>    创建任务分支
// /workspace worktree <name>  创建隔离 worktree
// /workspace thread <name>    新建干净聊天上下文
// /workspace list         列出所有
// /workspace switch <name>    切换
// /workspace merge <name>     合并回 main
// /workspace close <name>     关闭
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  initMode, getCurrentMode, getCurrentThread, listThreads,
  switchMode, createThread, switchThread, closeThread,
  createBranch, switchBranch, mergeBranch,
  createWorktree, listWorktrees,
  saveThreadMessages, loadThreadMessages,
  checkMainProtection, getCurrentGitBranch,
  type ModeKind,
  type Thread,
} from '../services/modeService.ts';

export const workspaceCommand: CommandDef = {
  name: 'workspace',
  description: '多模式: main(主线)/branch(分支)/worktree(隔离工位)/thread(聊天窗)',
  aliases: ['ws', 'm'],
  handler: async (ctx: CommandContext) => {
    // 首次调用初始化
    initMode();

    const sub = ctx.args[0] ?? '';

    // /workspace — 查看当前
    if (!sub) {
      const mode = getCurrentMode();
      const thread = getCurrentThread();
      const gitBranch = getCurrentGitBranch();
      const icon = mode === 'main' ? '🏠' : mode === 'branch' ? '🌿' : mode === 'worktree' ? '📦' : '💬';
      ctx.store?.addSystemCard(
        `${icon} 当前模式: ${mode}\n` +
        `Thread: ${thread.name} (${thread.id})\n` +
        `Git 分支: ${gitBranch || '(无 git)'}\n\n` +
        `用法:\n` +
        `  /workspace main              切到主线\n` +
        `  /workspace branch <name>     创建任务分支\n` +
        `  /workspace worktree <name>   创建隔离工位\n` +
        `  /workspace thread <name>     新建聊天窗\n` +
        `  /workspace list              列出所有\n` +
        `  /workspace switch <name>     切换\n` +
        `  /workspace merge <name>      合并回 main\n` +
        `  /workspace close <name>      关闭`
      );
      return;
    }

    // /workspace main
    if (sub === 'main') {
      // 先保存当前 thread
      // 切到 main thread
      switchMode('main', 'main');
      ctx.store?.addSystemCard(`🏠 已切到主线模式\n主线代码受保护，建议重大改动用 /workspace branch 或 /workspace worktree`);
      // 触发恢复 main thread 上下文
      process.emit('fm:thread-switch' as any, { threadId: 'main' });
      return;
    }

    // /workspace list
    if (sub === 'list' || sub === 'ls') {
      const threads = listThreads();
      const worktrees = listWorktrees();
      const lines: string[] = [];

      lines.push('Threads:');
      for (const t of threads) {
        const cur = t.id === getCurrentThread().id ? ' ← 当前' : '';
        const icon = t.branch ? (t.worktreePath ? '📦' : '🌿') : '💬';
        lines.push(`  ${icon} ${t.name} (${t.id})${cur}`);
      }

      if (worktrees.length > 0) {
        lines.push('\nWorktrees:');
        for (const w of worktrees) {
          lines.push(`  📦 ${w.branch || '(detached)'} → ${w.path}`);
        }
      }

      ctx.store?.addSystemCard(lines.join('\n'));
      return;
    }

    // /workspace branch <name>
    if (sub === 'branch' || sub === 'b') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addSystemCard('用法: /workspace branch <name>');
        return;
      }
      const r = createBranch(name);
      ctx.store?.addSystemCard(r.ok ? `🌿 ${r.message}` : `❌ ${r.message}`);
      if (r.ok) {
        process.emit('fm:thread-switch' as any, { threadId: getCurrentThread().id });
      }
      return;
    }

    // /workspace worktree <name>
    if (sub === 'worktree' || sub === 'w') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addSystemCard('用法: /workspace worktree <name>');
        return;
      }
      const r = createWorktree(name);
      ctx.store?.addSystemCard(r.ok ? `📦 ${r.message}` : `❌ ${r.message}`);
      if (r.ok) {
        process.emit('fm:thread-switch' as any, { threadId: getCurrentThread().id });
      }
      return;
    }

    // /workspace thread <name>
    if (sub === 'thread' || sub === 't') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addSystemCard('用法: /workspace thread <name>');
        return;
      }
      const t = createThread(name);
      switchMode('thread', t.id);
      ctx.store?.addSystemCard(`💬 新聊天窗: ${name} (${t.id})\n干净上下文，不受之前消息影响`);
      process.emit('fm:thread-switch' as any, { threadId: t.id });
      return;
    }

    // /workspace switch <name>
    if (sub === 'switch' || sub === 's') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addSystemCard('用法: /workspace switch <name>');
        return;
      }
      // 先按 thread name 找
      const threads = listThreads();
      const found = threads.find(t => t.name === name || t.id === name);
      if (found) {
        // 如果是 branch，同时切 git 分支
        if (found.branch) {
          const r = switchBranch(found.branch);
          if (!r.ok) {
            ctx.store?.addSystemCard(`❌ ${r.message}`);
            return;
          }
        } else {
          switchThread(found.id);
        }
        ctx.store?.addSystemCard(`✓ 已切换到 ${found.name}`);
        process.emit('fm:thread-switch' as any, { threadId: found.id });
      } else {
        ctx.store?.addSystemCard(`未找到: ${name}\n用 /workspace list 查看所有`);
      }
      return;
    }

    // /workspace merge <name>
    if (sub === 'merge') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addSystemCard('用法: /workspace merge <branch-name>');
        return;
      }
      const r = mergeBranch(name);
      ctx.store?.addSystemCard(r.ok ? `✓ ${r.message}` : `❌ ${r.message}`);
      return;
    }

    // /workspace close <name>
    if (sub === 'close' || sub === 'rm') {
      const name = ctx.args[1];
      if (!name) {
        ctx.store?.addSystemCard('用法: /workspace close <name>');
        return;
      }
      const threads = listThreads();
      const found = threads.find(t => t.name === name || t.id === name);
      if (!found) {
        ctx.store?.addSystemCard(`未找到: ${name}`);
        return;
      }
      if (closeThread(found.id)) {
        ctx.store?.addSystemCard(`✓ 已关闭 ${found.name}`);
        process.emit('fm:thread-switch' as any, { threadId: 'main' });
      } else {
        ctx.store?.addSystemCard(`❌ 无法关闭 ${found.name}（main 不能关闭）`);
      }
      return;
    }

    ctx.store?.addSystemCard(`未知子命令: ${sub}\n用 /workspace 查看用法`);
  },
};
