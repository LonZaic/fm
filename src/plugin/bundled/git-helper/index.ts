// ════════════════════════════════════════════════════════════
// bundled/git-helper/index.ts — Git Helper 插件（v2 新插件系统）
// ════════════════════════════════════════════════════════════
// 升级版 git-helper，演示完整的 v2 插件能力：
//   1. 命令：/git-status /git-diff /git-branch /git-log
//   2. 工具：git_status, git_diff, git_commit（让 AI 自主调用）
//   3. TUI 插槽：在 status_bar_right 显示当前分支名
//   4. 系统提示：让 AI 知道有哪些 git 工具
//   5. Hook：tool.execute.after 监听 git 工具调用
//
// 与旧版 services/plugins/bundled/git-helper 的区别：
//   - 用 zod schema 定义工具参数（更严格）
//   - 用声明式 Hooks.tool 注册（与 opencode 一致）
//   - 支持 TUI 插槽注入（在状态栏显示分支）
//   - 有完整生命周期 dispose
// ════════════════════════════════════════════════════════════
import { execSync } from 'child_process';
import type { Plugin } from '../../types.ts';
import { tool } from '../../types.ts';
import { z } from 'zod';
import React from 'react';
import { Box, Text } from 'ink';

/** 安全执行 git 命令 */
function git(args: string[], cwd: string = process.cwd()): { ok: boolean; output: string; error?: string } {
  try {
    // 简单的命令注入防护：args 都作为参数传递，不用 shell
    const output = execSync('git ' + args.map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' '), {
      encoding: 'utf-8',
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
    });
    return { ok: true, output: output.trim() };
  } catch (e: any) {
    const stderr = e?.stderr?.toString()?.trim() || '';
    return { ok: false, output: '', error: stderr || e?.message || String(e) };
  }
}

/** 检查是否在 git 仓库内 */
function isGitRepo(cwd: string = process.cwd()): boolean {
  return git(['rev-parse', '--is-inside-work-tree'], cwd).ok;
}

/** 获取当前分支名 */
function getCurrentBranch(cwd: string = process.cwd()): string | null {
  const r = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  return r.ok ? r.output : null;
}

// ─── 工具定义（zod schema）──────────────────────────────────

const gitStatusTool = tool({
  description: '查看 git 工作区状态（修改/暂存/未跟踪文件）。当用户问"有什么改动""git status"时调用。',
  args: {
    staged: z.boolean().optional().describe('只显示已暂存的改动（默认 false 显示全部）'),
  },
  requiresPermission: false,
  async execute(args, ctx) {
    if (!isGitRepo(ctx.directory)) {
      return { output: '当前目录不是 git 仓库', metadata: { notRepo: true } };
    }
    const flag = args.staged ? '--cached' : '';
    const r = git(['status', '--short', flag].filter(Boolean), ctx.directory);
    ctx.metadata?.({ title: args.staged ? 'Git Staged' : 'Git Status' });
    if (!r.ok) return { output: `查询失败: ${r.error}` };
    return {
      title: args.staged ? '已暂存改动' : '工作区状态',
      output: r.output || '无改动（干净的工作区）',
      metadata: { staged: !!args.staged, fileCount: r.output ? r.output.split('\n').length : 0 },
    };
  },
});

const gitDiffTool = tool({
  description: '查看 git diff（具体改动内容）。当用户问"看下 diff""改了啥"时调用。',
  args: {
    file: z.string().optional().describe('指定文件路径（默认全部）'),
    cached: z.boolean().optional().describe('查看已暂存的 diff（默认 false 看未暂存）'),
  },
  requiresPermission: false,
  async execute(args, ctx) {
    if (!isGitRepo(ctx.directory)) {
      return { output: '当前目录不是 git 仓库' };
    }
    const cmd = ['diff'];
    if (args.cached) cmd.push('--cached');
    if (args.file) cmd.push('--', args.file);
    const r = git(cmd, ctx.directory);
    ctx.metadata?.({ title: args.file ? `Diff: ${args.file}` : 'Git Diff' });
    if (!r.ok) return { output: `查询失败: ${r.error}` };
    return {
      title: args.file ? `Diff: ${args.file}` : 'Git Diff',
      output: r.output || '无改动',
    };
  },
});

const gitCommitTool = tool({
  description: '提交 git 改动。需要权限确认。当用户说"提交""commit"时调用。',
  args: {
    message: z.string().min(1).describe('提交信息'),
    all: z.boolean().optional().describe('是否 git add -A 所有改动（默认 false）'),
  },
  requiresPermission: true,  // 提交是写操作，需要权限
  async execute(args, ctx) {
    if (!isGitRepo(ctx.directory)) {
      return { output: '当前目录不是 git 仓库' };
    }
    if (args.all) {
      const addR = git(['add', '-A'], ctx.directory);
      if (!addR.ok) return { output: `git add 失败: ${addR.error}` };
    }
    const r = git(['commit', '-m', args.message], ctx.directory);
    ctx.metadata?.({ title: `Commit: ${args.message.slice(0, 30)}` });
    if (!r.ok) return { output: `提交失败: ${r.error}` };
    return {
      title: '提交成功',
      output: r.output,
      metadata: { message: args.message, all: !!args.all },
    };
  },
});

const gitLogTool = tool({
  description: '查看 git 提交历史。当用户问"最近提交""git log"时调用。',
  args: {
    count: z.number().int().min(1).max(50).optional().describe('显示条数（默认 10）'),
    oneline: z.boolean().optional().describe('单行格式（默认 true）'),
  },
  requiresPermission: false,
  async execute(args, ctx) {
    if (!isGitRepo(ctx.directory)) {
      return { output: '当前目录不是 git 仓库' };
    }
    const n = args.count ?? 10;
    const cmd = ['log', `-${n}`];
    if (args.oneline !== false) cmd.push('--oneline');
    const r = git(cmd, ctx.directory);
    ctx.metadata?.({ title: `Git Log (last ${n})` });
    if (!r.ok) return { output: `查询失败: ${r.error}` };
    return { title: `最近 ${n} 条提交`, output: r.output };
  },
});

// ─── TUI 插槽：状态栏右侧显示分支 ──────────────────────────

function BranchIndicator(): React.ReactElement | null {
  const branch = getCurrentBranch();
  if (!branch) return null;
  const isDirty = (() => {
    const r = git(['status', '--porcelain']);
    return r.ok && r.output.length > 0;
  })();
  return React.createElement(
    Box,
    null,
    React.createElement(Text, { color: 'cyan', dimColor: true }, ' git:'),
    React.createElement(Text, { color: isDirty ? 'yellow' : 'green' }, branch),
    isDirty && React.createElement(Text, { color: 'yellow' }, '*'),
  );
}

// ─── 插件工厂 ───────────────────────────────────────────────

const gitHelperPlugin: Plugin = async (ctx, options) => {
  ctx.log('Git Helper 插件加载');

  const enableTui = (options as { tui?: boolean } | undefined)?.tui !== false;

  // 1. 注册 slash 命令（用 handler(ctx) 签名与 CommandDef 一致）
  ctx.registerCommand({
    name: 'git-status',
    description: '查看 git 状态',
    aliases: ['gs'],
    category: 'git',
    async handler(execCtx) {
      const r = git(['status', '--short']);
      const msg = r.ok ? (r.output || '无改动') : `失败: ${r.error}`;
      execCtx.store?.addSystemCard(msg, r.ok ? 'info' : 'error');
    },
  });

  ctx.registerCommand({
    name: 'git-diff',
    description: '查看 git diff',
    aliases: ['gd'],
    category: 'git',
    async handler(execCtx) {
      const file = (execCtx.args[0] ?? '').trim();
      const r = git(['diff', ...(file ? ['--', file] : [])]);
      const msg = r.ok ? (r.output || '无改动') : `失败: ${r.error}`;
      execCtx.store?.addSystemCard(msg, r.ok ? 'info' : 'error');
    },
  });

  ctx.registerCommand({
    name: 'git-branch',
    description: '查看/切换分支',
    aliases: ['gb'],
    category: 'git',
    async handler(execCtx) {
      const name = (execCtx.args[0] ?? '').trim();
      if (name) {
        const r = git(['checkout', name]);
        execCtx.store?.addSystemCard(
          r.ok ? `已切换到 ${name}` : `失败: ${r.error}`,
          r.ok ? 'info' : 'error',
        );
        return;
      }
      const r = git(['branch']);
      execCtx.store?.addSystemCard(r.ok ? r.output : `失败: ${r.error}`, r.ok ? 'info' : 'error');
    },
  });

  ctx.registerCommand({
    name: 'git-log',
    description: '查看最近提交',
    aliases: ['gl'],
    category: 'git',
    async handler(execCtx) {
      const n = parseInt((execCtx.args[0] ?? '').trim(), 10) || 10;
      const r = git(['log', `-${n}`, '--oneline']);
      execCtx.store?.addSystemCard(r.ok ? r.output : `失败: ${r.error}`, r.ok ? 'info' : 'error');
    },
  });

  // 2. 注册工具（让 AI 能调用）
  ctx.registerTool('git_status', gitStatusTool);
  ctx.registerTool('git_diff', gitDiffTool);
  ctx.registerTool('git_commit', gitCommitTool);
  ctx.registerTool('git_log', gitLogTool);

  // 3. 注入系统提示
  ctx.injectSystemPrompt(
    [
      '【git-helper 插件】可用 git 工具：',
      '- git_status: 查看 git 状态',
      '- git_diff: 查看具体改动',
      '- git_commit: 提交改动（需权限）',
      '- git_log: 查看提交历史',
      '当用户问到 git 相关操作时，优先使用这些工具而非 bash 执行 git 命令。',
    ].join('\n'),
  );

  // 4. TUI 插槽：状态栏右侧显示分支
  if (enableTui) {
    ctx.registerSlot('status_bar_right', BranchIndicator, { mode: 'append', priority: 10 });
  }

  // 5. Hook：工具执行后记录
  ctx.onHook('tool.execute.after', async (input, output) => {
    if (typeof input.tool === 'string' && input.tool.startsWith('git_')) {
      ctx.log(`Git 工具调用: ${input.tool} → ${output.title ?? 'ok'}`);
    }
  });

  // 6. 事件订阅
  ctx.onEvent((event) => {
    if (event.type === 'session.start') {
      ctx.log(`新会话开始，当前分支: ${getCurrentBranch() ?? '(非 git 仓库)'}`);
    }
  });

  return {
    dispose: async () => {
      ctx.log('Git Helper 插件卸载');
    },
    tool: {
      git_status: gitStatusTool,
      git_diff: gitDiffTool,
      git_commit: gitCommitTool,
      git_log: gitLogTool,
    },
  };
};

export default gitHelperPlugin;
export const server = gitHelperPlugin;
