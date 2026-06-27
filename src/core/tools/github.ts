// ============================================================
// github.ts — GitHub API 操作（搜索/Issue/PR/文件）
// ============================================================
import type { ToolDef } from '../types.js'

const GITHUB_API = 'https://api.github.com'

function authHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN
  const h: Record<string, string> = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'fm-cli',
  }
  if (token) h['Authorization'] = `Bearer ${token}`
  return h
}

export const githubTool: ToolDef = {
  name: 'github',
  description: 'GitHub API 操作：搜索仓库、查看 Issue/PR、创建 Issue、列出文件。需要设置 GITHUB_TOKEN 环境变量（可选，未设置时只能公开数据，速率受限）。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['search_repos', 'get_repo', 'list_issues', 'create_issue', 'list_prs', 'get_pr', 'list_files'], description: '操作类型' },
      repo: { type: 'string', description: '仓库名，格式 owner/repo。search_repos 时填搜索关键词。' },
      title: { type: 'string', description: 'create_issue 时的标题' },
      body: { type: 'string', description: 'create_issue 时的内容' },
      state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Issue/PR 状态过滤' },
    },
    required: ['action'],
  },
  handler: async (args) => {
    const action = String(args.action)
    const repo = String(args.repo || '')
    const state = String(args.state || 'open')

    try {
      if (action === 'search_repos') {
        const q = encodeURIComponent(repo)
        const res = await fetch(`${GITHUB_API}/search/repositories?q=${q}&per_page=10`, { headers: authHeaders() })
        const data = await res.json()
        if (!data.items?.length) return `未找到仓库: ${repo}`
        return data.items.slice(0, 10).map((r: any) =>
          `${r.full_name} ★${r.stargazers_count} — ${r.description || '(无描述)'}`,
        ).join('\n')
      }

      if (action === 'get_repo') {
        const res = await fetch(`${GITHUB_API}/repos/${repo}`, { headers: authHeaders() })
        if (!res.ok) return `仓库不存在或无权访问: ${repo}`
        const r = await res.json()
        return [
          `${r.full_name} ★${r.stargazers_count}`,
          `描述: ${r.description || '(无)'}`,
          `语言: ${r.language || '(未知)'}`,
          `默认分支: ${r.default_branch}`,
          `克隆: ${r.clone_url}`,
        ].join('\n')
      }

      if (action === 'list_issues') {
        const res = await fetch(`${GITHUB_API}/repos/${repo}/issues?state=${state}&per_page=20`, { headers: authHeaders() })
        if (!res.ok) return `获取 Issue 失败: ${res.status}`
        const items = await res.json()
        if (!items.length) return `没有 ${state} Issue`
        return items.map((i: any) =>
          `#${i.number} [${i.state}] ${i.title} (@${i.user?.login})`,
        ).join('\n')
      }

      if (action === 'create_issue') {
        if (!process.env.GITHUB_TOKEN) return '创建 Issue 需要 GITHUB_TOKEN 环境变量'
        const res = await fetch(`${GITHUB_API}/repos/${repo}/issues`, {
          method: 'POST',
          headers: { ...authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: args.title, body: args.body }),
        })
        if (!res.ok) return `创建失败: ${res.status} ${await res.text()}`
        const i = await res.json()
        return `已创建 Issue #${i.number}: ${i.html_url}`
      }

      if (action === 'list_prs') {
        const res = await fetch(`${GITHUB_API}/repos/${repo}/pulls?state=${state}&per_page=20`, { headers: authHeaders() })
        if (!res.ok) return `获取 PR 失败: ${res.status}`
        const items = await res.json()
        if (!items.length) return `没有 ${state} PR`
        return items.map((p: any) =>
          `#${p.number} [${p.state}] ${p.title} (@${p.user?.login} → ${p.base?.ref})`,
        ).join('\n')
      }

      if (action === 'get_pr') {
        const prNum = args.title // 复用 title 字段传 PR 编号
        const res = await fetch(`${GITHUB_API}/repos/${repo}/pulls/${prNum}`, { headers: authHeaders() })
        if (!res.ok) return `获取 PR 失败: ${res.status}`
        const p = await res.json()
        return [
          `PR #${p.number}: ${p.title}`,
          `状态: ${p.state} | 合并: ${p.merged ? '是' : '否'}`,
          `作者: @${p.user?.login}`,
          `分支: ${p.head?.ref} → ${p.base?.ref}`,
          `改动: +${p.additions} -${p.deletions} (${p.changed_files} 文件)`,
          `链接: ${p.html_url}`,
        ].join('\n')
      }

      if (action === 'list_files') {
        const res = await fetch(`${GITHUB_API}/repos/${repo}/contents`, { headers: authHeaders() })
        if (!res.ok) return `获取文件列表失败: ${res.status}`
        const items = await res.json()
        return items.map((f: any) => `${f.type === 'dir' ? '📁' : '📄'} ${f.name}`).join('\n')
      }

      return `未知操作: ${action}`
    } catch (e: any) {
      return `GitHub 操作失败: ${e?.message || String(e)}`
    }
  },
}
