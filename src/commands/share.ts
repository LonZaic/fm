// ════════════════════════════════════════════════════════════
// /share — 导出当前会话为可分享的 HTML/Markdown/JSON（对标 OpenCode）
// ════════════════════════════════════════════════════════════
// 命令：
//   /share              默认导出 HTML（带样式、可浏览器打开）
//   /share html         导出 HTML（还原 TUI 卡片视觉）
//   /share md           导出 Markdown
//   /share json         导出原始 JSON（含完整卡片数据，可重新导入）
//   /share path         显示导出目录
//   /share list         列出最近导出
//
// 输出位置：~/.fm/shares/<sessionId>-<timestamp>.{html|md|json}
// 导出后会显示完整文件路径，用户可手动复制或上传分享。
//
// 阶段6 增强:
//   1. JSON 导出（完整会话数据：messages + plan + memoryDoc + 元信息）
//   2. HTML 导出还原 TUI 卡片视觉:
//      - Plan 卡片带边框、步骤勾选状态
//      - Reasoning 卡片可折叠
//      - Tool 卡片显示 命令 + 输出（不再只是计数）
//      - 暗色主题（贴近 TUI 视觉）
// ════════════════════════════════════════════════════════════
import { join } from 'path';
import { homedir } from 'os';
import { writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'fs';
import type { CommandDef, CommandContext } from './index.ts';
import { loadSession } from '../core/session.ts';
import type { Message, Plan, MemoryDocument } from '../core/types.ts';

const SHARES_DIR = join(homedir(), '.fm', 'shares');
const FM_CLI_VERSION = '1.0.0';

function ensureSharesDir(): void {
  if (!existsSync(SHARES_DIR)) mkdirSync(SHARES_DIR, { recursive: true });
}

/** HTML 转义 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Markdown 转义 */
function escapeMd(s: string): string {
  return s.replace(/`/g, '\\`');
}

/** 格式化时间戳 */
function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN');
}

// ─── JSON 导出格式 ────────────────────────────────────────
/** JSON 导出的完整结构（可被 /import 重新导入） */
export interface SessionExportJson {
  /** 格式标识，用于 /import 校验 */
  format: 'fm-cli-session';
  /** fm-cli 版本（向前兼容用） */
  version: string;
  /** 导出时间戳 */
  exportedAt: number;
  /** 原会话 ID（导入时可作为参考，新会话会生成新 ID） */
  sourceSessionId: string;
  /** 会话名称 */
  sessionName: string;
  /** 完整消息列表 */
  messages: Message[];
  /** 当前计划（可能为 null） */
  plan: Plan | null;
  /** 记忆文档 */
  memoryDoc: MemoryDocument;
  /** 创建时间 */
  createdAt: number;
  /** 最后更新时间 */
  updatedAt: number;
  /** 项目路径列表 */
  projectPaths: string[];
  /** 工作目录 */
  cwd?: string;
}

/** 把消息渲染成 Markdown */
function messagesToMarkdown(
  messages: Message[],
  sessionName: string,
  plan: Plan | null,
): string {
  const lines: string[] = [];
  lines.push(`# ${sessionName}`);
  lines.push('');
  lines.push(`> 导出自 fm-cli · ${new Date().toLocaleString('zh-CN')}`);
  lines.push('');

  // 计划卡片
  if (plan) {
    lines.push('---');
    lines.push('');
    lines.push('## 📋 计划');
    lines.push('');
    lines.push(`**${plan.title}**`);
    lines.push('');
    for (const step of plan.steps) {
      const mark = step.status === 'done' ? '[x]' : step.status === 'doing' ? '[~]' : '[ ]';
      lines.push(`- ${mark} ${step.description}`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');

  for (const m of messages) {
    const time = fmtTime(m.timestamp);
    if (m.role === 'user') {
      lines.push(`## 👤 用户 · ${time}`);
      lines.push('');
      lines.push(m.content);
      lines.push('');
    } else if (m.role === 'assistant') {
      lines.push(`## 🤖 AI · ${time}`);
      lines.push('');
      if (m.reasoning) {
        lines.push('<details><summary>🧠 思考过程</summary>');
        lines.push('');
        lines.push('```');
        lines.push(m.reasoning);
        lines.push('```');
        lines.push('');
        lines.push('</details>');
        lines.push('');
      }
      lines.push(m.content);
      lines.push('');
      // 工具调用：渲染命令 + 输出（不再只显示计数）
      if (m.toolCalls && m.toolCalls.length > 0) {
        lines.push('### 🔧 工具调用');
        lines.push('');
        for (let i = 0; i < m.toolCalls.length; i++) {
          const tc = m.toolCalls[i]!;
          const tr = m.toolResults?.find(r => r.toolCallId === tc.id);
          lines.push(`<details><summary><code>${escapeMd(tc.name)}</code> · ${escapeMd(formatArgsShort(tc.args))}</summary>`);
          lines.push('');
          lines.push('**参数:**');
          lines.push('```json');
          lines.push(JSON.stringify(tc.args, null, 2));
          lines.push('```');
          if (tr) {
            lines.push('');
            lines.push('**输出:**');
            lines.push('```');
            lines.push(tr.output.slice(0, 2000));
            lines.push('```');
          }
          lines.push('');
          lines.push('</details>');
          lines.push('');
        }
      }
    } else if (m.role === 'system') {
      lines.push(`> 📢 系统 · ${time}: ${m.content}`);
      lines.push('');
    } else if (m.role === 'tool') {
      lines.push(`> 🔧 工具结果 · ${time}`);
      lines.push('');
      lines.push('```');
      lines.push(m.content);
      lines.push('```');
      lines.push('');
    } else {
      lines.push(`_(${m.role})_ ${m.content}`);
      lines.push('');
    }
  }

  lines.push('---');
  lines.push('');
  lines.push(`_共 ${messages.length} 条消息_`);
  return lines.join('\n');
}

/** 工具参数简短摘要（用于标题） */
function formatArgsShort(args: Record<string, unknown>): string {
  const cmd = args.command as string | undefined;
  if (cmd) return cmd.slice(0, 60);
  const path = args.path as string | undefined;
  if (path) return path.slice(0, 60);
  const pattern = args.pattern as string | undefined;
  if (pattern) return pattern.slice(0, 60);
  const query = args.query as string | undefined;
  if (query) return query.slice(0, 60);
  return JSON.stringify(args).slice(0, 60);
}

/** 把消息渲染成 HTML（还原 TUI 卡片视觉） */
function messagesToHtml(
  messages: Message[],
  sessionName: string,
  plan: Plan | null,
): string {
  const blocks: string[] = [];

  blocks.push('<!DOCTYPE html>');
  blocks.push('<html lang="zh-CN">');
  blocks.push('<head>');
  blocks.push('<meta charset="UTF-8">');
  blocks.push(`<title>${escapeHtml(sessionName)} · 会话导出</title>`);
  blocks.push('<style>');
  blocks.push(STYLE_CSS);
  blocks.push('</style>');
  blocks.push('</head>');
  blocks.push('<body>');
  blocks.push('<header>');
  blocks.push(`<h1>${escapeHtml(sessionName)}</h1>`);
  blocks.push(`<div class="meta">导出自 fm-cli · ${escapeHtml(new Date().toLocaleString('zh-CN'))} · 共 ${messages.length} 条消息</div>`);
  blocks.push('</header>');
  blocks.push('<main>');

  // 计划卡片（还原 TUI PlanCard 边框）
  if (plan) {
    blocks.push('<div class="plan-card">');
    blocks.push('<div class="plan-head">📋 计划</div>');
    blocks.push(`<div class="plan-title">${escapeHtml(plan.title)}</div>`);
    blocks.push('<div class="plan-steps">');
    for (const step of plan.steps) {
      const icon = step.status === 'done' ? '✓' : step.status === 'doing' ? '▸' : '○';
      const cls = step.status === 'done' ? 'done' : step.status === 'doing' ? 'doing' : 'pending';
      blocks.push(`<div class="plan-step ${cls}"><span class="step-icon">${icon}</span><span class="step-text">${escapeHtml(step.description)}</span></div>`);
    }
    blocks.push('</div>');
    blocks.push('</div>');
  }

  for (const m of messages) {
    const time = escapeHtml(fmtTime(m.timestamp));
    if (m.role === 'user') {
      blocks.push('<div class="msg user">');
      blocks.push('<div class="head"><span class="avatar">👤</span> 用户 · <span class="time">' + time + '</span></div>');
      blocks.push(`<div class="body">${escapeHtml(m.content)}</div>`);
      blocks.push('</div>');
    } else if (m.role === 'assistant') {
      blocks.push('<div class="msg assistant">');
      blocks.push('<div class="head"><span class="avatar">🤖</span> AI · <span class="time">' + time + '</span></div>');
      // 思考过程（还原 TUI ReasoningCard 折叠）
      if (m.reasoning) {
        blocks.push('<details class="reasoning"><summary>🧠 思考过程</summary>');
        blocks.push(`<pre>${escapeHtml(m.reasoning)}</pre>`);
        blocks.push('</details>');
      }
      blocks.push(`<div class="body">${escapeHtml(m.content)}</div>`);
      // 工具卡片（还原 TUI ToolCard 命令 + 输出）
      if (m.toolCalls && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          const tr = m.toolResults?.find(r => r.toolCallId === tc.id);
          blocks.push('<div class="tool-card">');
          blocks.push(`<div class="tool-head"><span class="tool-icon">🔧</span> <code>${escapeHtml(tc.name)}</code> · <span class="tool-args">${escapeHtml(formatArgsShort(tc.args))}</span></div>`);
          blocks.push('<details class="tool-detail"><summary>详细</summary>');
          blocks.push('<div class="tool-section">参数:</div>');
          blocks.push(`<pre class="tool-params">${escapeHtml(JSON.stringify(tc.args, null, 2))}</pre>`);
          if (tr) {
            blocks.push(`<div class="tool-section">${tr.isError ? '❌ 错误输出:' : '✓ 输出:'}</div>`);
            blocks.push(`<pre class="tool-output ${tr.isError ? 'is-error' : ''}">${escapeHtml(tr.output.slice(0, 4000))}</pre>`);
          }
          blocks.push('</details>');
          blocks.push('</div>');
        }
      }
      blocks.push('</div>');
    } else if (m.role === 'system') {
      blocks.push('<div class="msg system">');
      blocks.push('<div class="head"><span class="avatar">📢</span> 系统 · <span class="time">' + time + '</span></div>');
      blocks.push(`<div class="body">${escapeHtml(m.content)}</div>`);
      blocks.push('</div>');
    } else if (m.role === 'tool') {
      blocks.push('<div class="msg tool">');
      blocks.push('<div class="head"><span class="avatar">🔧</span> 工具结果 · <span class="time">' + time + '</span></div>');
      blocks.push(`<div class="body"><pre>${escapeHtml(m.content.slice(0, 4000))}</pre></div>`);
      blocks.push('</div>');
    }
  }

  blocks.push('</main>');
  blocks.push('<footer>');
  blocks.push('<div class="footer-text">由 fm-cli 导出 · 使用 /import 可重新导入 JSON 会话</div>');
  blocks.push('</footer>');
  blocks.push('</body></html>');
  return blocks.join('\n');
}

/** 列出最近导出的文件 */
function listShares(): { name: string; size: number; mtime: number }[] {
  if (!existsSync(SHARES_DIR)) return [];
  const files = readdirSync(SHARES_DIR);
  return files
    .map(name => {
      const full = join(SHARES_DIR, name);
      const st = statSync(full);
      return { name, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 10);
}

const STYLE_CSS = `
* { box-sizing: border-box; }
:root {
  --bg: #0d1117;
  --bg-card: #161b22;
  --bg-code: #010409;
  --border: #30363d;
  --border-strong: #484f58;
  --text: #e6edf3;
  --text-dim: #8b949e;
  --accent-user: #58a6ff;
  --accent-ai: #3fb950;
  --accent-sys: #d29922;
  --accent-tool: #bc8cff;
  --accent-plan: #f778ba;
  --error: #f85149;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #f6f8fa;
    --bg-card: #ffffff;
    --bg-code: #f6f8fa;
    --border: #d0d7de;
    --border-strong: #8c959f;
    --text: #1f2328;
    --text-dim: #656d76;
    --accent-user: #0969da;
    --accent-ai: #1a7f37;
    --accent-sys: #bf8700;
    --accent-tool: #8250df;
    --accent-plan: #bf3989;
    --error: #cf222e;
  }
}
body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  max-width: 920px;
  margin: 0 auto; padding: 24px;
  background: var(--bg); color: var(--text);
  line-height: 1.6;
}
header { text-align: center; padding: 24px 0; border-bottom: 2px solid var(--border); margin-bottom: 24px; }
header h1 { margin: 0 0 8px 0; font-size: 24px; }
.meta { color: var(--text-dim); font-size: 13px; }
main { padding-bottom: 80px; }

/* 消息卡片 */
.msg {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 18px;
  margin-bottom: 14px;
}
.msg .head { font-weight: 600; margin-bottom: 8px; font-size: 14px; display: flex; align-items: center; gap: 6px; }
.msg .avatar { font-size: 16px; }
.msg .time { color: var(--text-dim); font-weight: 400; margin-left: auto; }
.msg .body { white-space: pre-wrap; word-wrap: break-word; font-size: 14px; line-height: 1.65; }
.msg.user { border-left: 4px solid var(--accent-user); }
.msg.assistant { border-left: 4px solid var(--accent-ai); }
.msg.system { border-left: 4px solid var(--accent-sys); background: rgba(210, 153, 34, 0.08); }
.msg.tool { border-left: 4px solid var(--accent-tool); }
.msg .body pre { background: var(--bg-code); padding: 10px; border-radius: 6px; overflow-x: auto; font-size: 12px; margin: 0; }

/* 思考过程（折叠） */
.reasoning { margin-bottom: 10px; border-left: 3px solid var(--text-dim); padding-left: 10px; }
.reasoning summary { cursor: pointer; color: var(--text-dim); font-size: 13px; user-select: none; }
.reasoning pre { background: var(--bg-code); padding: 10px; border-radius: 6px; overflow-x: auto; font-size: 12px; margin-top: 8px; white-space: pre-wrap; }

/* 工具卡片 */
.tool-card {
  margin-top: 10px;
  background: var(--bg-code);
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.tool-head { padding: 8px 12px; background: rgba(188, 140, 255, 0.1); border-bottom: 1px solid var(--border); font-size: 13px; }
.tool-head code { color: var(--accent-tool); font-weight: 600; }
.tool-args { color: var(--text-dim); margin-left: 6px; font-family: ui-monospace, SFMono-Regular, monospace; }
.tool-detail summary { cursor: pointer; padding: 6px 12px; font-size: 12px; color: var(--text-dim); }
.tool-section { padding: 4px 12px; font-size: 12px; color: var(--text-dim); }
.tool-params, .tool-output {
  margin: 0 12px 10px; padding: 8px; background: var(--bg); border-radius: 4px;
  font-size: 12px; overflow-x: auto; white-space: pre-wrap; word-wrap: break-word;
  max-height: 400px; overflow-y: auto;
}
.tool-output.is-error { border-left: 3px solid var(--error); color: var(--error); }

/* 计划卡片（还原 TUI PlanCard 边框） */
.plan-card {
  background: var(--bg-card);
  border: 2px solid var(--accent-plan);
  border-radius: 8px;
  padding: 14px 18px;
  margin-bottom: 16px;
}
.plan-head { font-weight: 700; color: var(--accent-plan); margin-bottom: 6px; font-size: 14px; }
.plan-title { font-size: 15px; font-weight: 600; margin-bottom: 10px; }
.plan-steps { display: flex; flex-direction: column; gap: 4px; }
.plan-step { display: flex; align-items: flex-start; gap: 8px; font-size: 14px; padding: 2px 0; }
.plan-step .step-icon { width: 18px; flex-shrink: 0; font-weight: 700; }
.plan-step.done { color: var(--text-dim); text-decoration: line-through; }
.plan-step.done .step-icon { color: var(--accent-ai); }
.plan-step.doing .step-icon { color: var(--accent-sys); }
.plan-step.pending .step-icon { color: var(--text-dim); }

footer { text-align: center; padding: 20px 0; color: var(--text-dim); font-size: 12px; border-top: 1px solid var(--border); }
`;

export const shareCommand: CommandDef = {
  name: 'share',
  description: '导出当前会话为可分享的 HTML/Markdown/JSON',
  aliases: ['export'],
  handler: async (ctx: CommandContext) => {
    const fmt = (ctx.args[0] ?? 'html').toLowerCase();
    if (fmt !== 'html' && fmt !== 'md' && fmt !== 'json' && fmt !== 'path' && fmt !== 'list') {
      ctx.store?.addSystemCard(
        '用法:\n' +
        '  /share              导出 HTML\n' +
        '  /share html         导出 HTML（还原 TUI 卡片视觉）\n' +
        '  /share md           导出 Markdown\n' +
        '  /share json         导出 JSON（含完整卡片数据，可 /import 导入）\n' +
        '  /share path         显示导出目录\n' +
        '  /share list         列出最近导出'
      );
      return;
    }

    if (fmt === 'path') {
      ctx.store?.addSystemCard(`导出目录: ${SHARES_DIR}`);
      return;
    }

    if (fmt === 'list') {
      const shares = listShares();
      if (shares.length === 0) {
        ctx.store?.addSystemCard('暂无导出文件\n用 /share html|md|json 开始导出');
        return;
      }
      const rows = shares.map((s, i) => {
        const kb = (s.size / 1024).toFixed(1);
        const time = new Date(s.mtime).toLocaleString('zh-CN');
        return `  [${i + 1}] ${s.name} · ${kb}KB · ${time}`;
      }).join('\n');
      ctx.store?.addSystemCard(`最近导出 (${shares.length}):\n${rows}\n\n目录: ${SHARES_DIR}`);
      return;
    }

    const sessionId = ctx.session.getId();
    if (!sessionId) {
      ctx.store?.addErrorCard('未找到当前会话 ID，无法导出');
      return;
    }

    try {
      const session = await loadSession(sessionId);
      // 优先从持久化加载，没有则用内存中的当前会话
      const messages = session?.messages ?? ctx.session.getMessages();
      const plan = session?.plan ?? ctx.session.getPlan();
      const memoryDoc = session ? (session as any).memoryDoc ?? ctx.session.getMemoryDoc() : ctx.session.getMemoryDoc();

      if (!messages || messages.length === 0) {
        ctx.store?.addErrorCard('当前会话没有消息，无法导出');
        return;
      }

      ensureSharesDir();
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const baseName = `${sessionId.slice(0, 12)}-${ts}`;
      const sessionName = session?.name ?? `会话 ${new Date().toLocaleString('zh-CN')}`;

      if (fmt === 'json') {
        // JSON 导出（完整数据，可被 /import 重新导入）
        const exportData: SessionExportJson = {
          format: 'fm-cli-session',
          version: FM_CLI_VERSION,
          exportedAt: Date.now(),
          sourceSessionId: sessionId,
          sessionName,
          messages,
          plan,
          memoryDoc,
          createdAt: session?.createdAt ?? Date.now(),
          updatedAt: session?.updatedAt ?? Date.now(),
          projectPaths: session?.projectPaths ?? [],
          cwd: session?.cwd ?? process.cwd(),
        };
        const fullPath = join(SHARES_DIR, `${baseName}.json`);
        writeFileSync(fullPath, JSON.stringify(exportData, null, 2), 'utf8');
        ctx.store?.addSystemCard(
          `✓ 已导出 JSON\n` +
          `路径: ${fullPath}\n` +
          `消息数: ${messages.length} · 计划: ${plan ? plan.steps.length + '步' : '无'}\n\n` +
          `用 /import ${fullPath} 可重新导入这个会话`
        );
      } else if (fmt === 'md') {
        const fullPath = join(SHARES_DIR, `${baseName}.md`);
        const content = messagesToMarkdown(messages, sessionName, plan);
        writeFileSync(fullPath, content, 'utf8');
        ctx.store?.addSystemCard(
          `✓ 已导出 Markdown\n` +
          `路径: ${fullPath}\n` +
          `消息数: ${messages.length}\n\n` +
          `把 MD 上传到任何 Markdown 平台分享`
        );
      } else {
        // html
        const fullPath = join(SHARES_DIR, `${baseName}.html`);
        const content = messagesToHtml(messages, sessionName, plan);
        writeFileSync(fullPath, content, 'utf8');
        ctx.store?.addSystemCard(
          `✓ 已导出 HTML\n` +
          `路径: ${fullPath}\n` +
          `消息数: ${messages.length} · 计划: ${plan ? plan.steps.length + '步' : '无'}\n\n` +
          `直接用浏览器打开 HTML 分享`
        );
      }
    } catch (e: any) {
      ctx.store?.addErrorCard(`导出失败: ${e?.message || e}`);
    }
  },
};
