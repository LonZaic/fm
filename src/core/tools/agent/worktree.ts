// ============================================================
// cc/worktree.ts — git worktree 隔离 enter/exit
// ============================================================
import type { ToolDef } from '../../types.js'
import { execSync } from 'node:child_process'

function gitCmd(cmd: string): { ok: boolean; output: string } {
  try {
    const out = execSync(cmd, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return { ok: true, output: out }
  } catch (e: any) {
    return { ok: false, output: e?.stderr || e?.message || String(e) }
  }
}

export const worktreeEnterTool: ToolDef = {
  name: 'worktree_enter',
  description: '创建并进入隔离的 git worktree 工作区。所有改动隔离在新分支，不影响主线。',
  requiresPermission: true,
  parameters: {
    type: 'object',
    properties: {
      branch: { type: 'string', description: '新分支名（如 feat/auth）' },
      base: { type: 'string', description: '基于的分支（默认当前分支）' },
      path: { type: 'string', description: 'worktree 路径（默认 ../<repo>-<branch>）' },
    },
    required: ['branch'],
  },
  handler: async (args: Record<string, unknown>) => {
    const branch = String(args.branch || '')
    const base = String(args.base || '')
    if (!branch) return JSON.stringify({ ok: false, error: 'branch 必填' })
    const wtPath = `../${branch.replace(/\//g, '-')}`
    const cmd = base
      ? `git worktree add -b ${branch} ${wtPath} ${base}`
      : `git worktree add -b ${branch} ${wtPath}`
    const r = gitCmd(cmd)
    if (!r.ok) return JSON.stringify({ ok: false, error: r.output })
    process.emit('fm:worktree-changed' as any, { branch, path: wtPath })
    return JSON.stringify({ ok: true, branch, message: `worktree 已创建: ${wtPath}` })
  },
}

export const worktreeExitTool: ToolDef = {
  name: 'worktree_exit',
  description: '退出当前 worktree（可选合并回主线）。',
  requiresPermission: true,
  parameters: {
    type: 'object',
    properties: {
      branch: { type: 'string', description: '要退出的 worktree 分支' },
      merge_to: { type: 'string', description: '合并到哪个分支（如 main）。不填则只移除 worktree' },
    },
  },
  handler: async (args: Record<string, unknown>) => {
    const branch = String(args.branch || '')
    const mergeTo = String(args.merge_to || '')
    let out = ''
    if (mergeTo && branch) {
      const r1 = gitCmd(`git checkout ${mergeTo}`)
      if (!r1.ok) return JSON.stringify({ ok: false, error: r1.output })
      const r2 = gitCmd(`git merge ${branch}`)
      if (!r2.ok) return JSON.stringify({ ok: false, error: r2.output })
      out += r1.output + r2.output
    }
    if (branch) {
      const wtPath = `../${branch.replace(/\//g, '-')}`
      gitCmd(`git worktree remove ${wtPath} --force`)
    }
    process.emit('fm:worktree-changed' as any, { branch: null })
    return JSON.stringify({ ok: true, output: out, message: `worktree ${branch || ''} 已退出${mergeTo ? `并合并到 ${mergeTo}` : ''}` })
  },
}
