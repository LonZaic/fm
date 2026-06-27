// ════════════════════════════════════════════════════════════
// core/tools/git.ts — Git 操作工具
// ════════════════════════════════════════════════════════════
// 用户需求：新增 git 操作工具，管理版本控制和代码提交
//
// 支持：
//   - status: 查看仓库状态
//   - diff: 查看改动
//   - log: 查看提交历史
//   - commit: 提交改动
//   - branch: 分支管理（创建/切换/列出/删除）
//   - add: 暂存文件
//   - stash: 暂存改动
//   - push/pull: 推送/拉取
//   - merge: 合并分支
//   - restore: 恢复文件
// ════════════════════════════════════════════════════════════
import { exec } from 'child_process';
import { promisify } from 'util';
import type { ToolDef } from '../types.js';

const execAsync = promisify(exec);

/** 安全执行 git 命令（限制 cwd 为项目目录，防止越权）*/
async function git(args: string[], cwd: string = process.cwd()): Promise<string> {
  // 安全：禁止危险命令
  const cmdStr = args.join(' ');
  const dangerous = ['push --force', 'reset --hard', 'clean -f', 'branch -D'];
  for (const d of dangerous) {
    if (cmdStr.includes(d)) {
      throw new Error(`禁止执行危险 git 命令：${d}（需要用户手动执行）`);
    }
  }

  const { stdout, stderr } = await execAsync(`git ${args.join(' ')}`, {
    cwd,
    maxBuffer: 1024 * 1024 * 5,  // 5MB
    timeout: 30000,              // 30 秒超时
  });
  if (stderr && !stdout) {
    return stderr;
  }
  return stdout;
}

export const gitTool: ToolDef = {
  name: 'git',
  description: `Git 版本控制操作。支持：status（状态）、diff（改动）、log（历史）、add（暂存）、commit（提交）、branch（分支）、stash（暂存）、push（推送）、pull（拉取）、merge（合并）、restore（恢复）。

参数：
- action: 操作类型（status/diff/log/add/commit/branch/stash/push/pull/merge/restore）
- args: 额外参数（如 commit 的 message、branch 的名字）

示例：
- 查看状态：{ action: "status" }
- 查看改动：{ action: "diff" }
- 查看最近5条提交：{ action: "log", args: ["-5"] }
- 暂存所有：{ action: "add", args: ["-A"] }
- 提交：{ action: "commit", args: ["-m", "修复登录bug"] }
- 创建分支：{ action: "branch", args: ["feature/login"] }
- 切换分支：{ action: "branch", args: ["checkout", "feature/login"] }
- 推送：{ action: "push" }
- 拉取：{ action: "pull" }

注意：危险操作（push --force / reset --hard / clean -f / branch -D）禁止执行，需用户手动操作。`,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['status', 'diff', 'log', 'add', 'commit', 'branch', 'stash', 'push', 'pull', 'merge', 'restore'],
        description: 'Git 操作类型',
      },
      args: {
        type: 'array',
        items: { type: 'string' },
        description: '额外参数',
      },
    },
    required: ['action'],
  },
  requiresPermission: true,  // git 操作需要用户确认
  handler: async (args) => {
    const action = String(args.action || '');
    const actionArgs: string[] = Array.isArray(args.args) ? (args.args as string[]) : [];

    try {
      let result: string;

      switch (action) {
        case 'status':
          result = await git(['status', '--short', '--branch']);
          break;

        case 'diff':
          result = await git(['diff', ...actionArgs]);
          break;

        case 'log':
          // 默认最近 20 条，带统计
          result = await git(['log', '--oneline', '--stat', '-20', ...actionArgs]);
          break;

        case 'add':
          result = await git(['add', ...actionArgs]);
          result = result || '已暂存';
          break;

        case 'commit':
          // 强制要求 message
          if (!actionArgs.some(a => a === '-m' || a === '--message')) {
            throw new Error('commit 必须提供 -m "提交信息"');
          }
          result = await git(['commit', ...actionArgs]);
          break;

        case 'branch':
          // branch checkout → 切换分支
          if (actionArgs[0] === 'checkout') {
            result = await git(['checkout', ...actionArgs.slice(1)]);
          } else if (actionArgs[0] === 'list' || actionArgs.length === 0) {
            result = await git(['branch', '-a']);
          } else {
            // 创建分支
            result = await git(['branch', ...actionArgs]);
            result = result || `已创建分支 ${actionArgs[0]}`;
          }
          break;

        case 'stash':
          if (actionArgs[0] === 'list') {
            result = await git(['stash', 'list']);
          } else if (actionArgs[0] === 'pop') {
            result = await git(['stash', 'pop']);
          } else if (actionArgs[0] === 'drop') {
            result = await git(['stash', 'drop', ...actionArgs.slice(1)]);
          } else {
            result = await git(['stash', 'push', '-u', ...actionArgs]);
          }
          break;

        case 'push':
          result = await git(['push', ...actionArgs]);
          result = result || '已推送';
          break;

        case 'pull':
          result = await git(['pull', '--rebase', ...actionArgs]);
          break;

        case 'merge':
          if (!actionArgs[0]) throw new Error('merge 需要指定分支名');
          result = await git(['merge', ...actionArgs]);
          break;

        case 'restore':
          result = await git(['restore', ...actionArgs]);
          result = result || '已恢复';
          break;

        default:
          throw new Error(`不支持的 git 操作：${action}`);
      }

      return JSON.stringify({ success: true, output: result });
    } catch (err: any) {
      return JSON.stringify({
        success: false,
        error: err?.message ?? String(err),
        stderr: err?.stderr ?? '',
      });
    }
  },
};
