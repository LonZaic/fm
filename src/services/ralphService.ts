// ════════════════════════════════════════════════════════════
// services/ralphService.ts — Ralph 自主循环模式
// ────────────────────────────────────────────────────────────
// 融合 ralph-loop 思想到 fm-cli:
//   - PRD 驱动: 把任务拆成可机械验证的用户故事
//   - 干净上下文: 每个故事用全新 agent state 执行（不污染）
//   - 机械验证: 故事完成后跑验证命令（test/lint/build），通过才标记 done
//   - 状态外化: 进度写入 ~/.fm-cli/ralph/<session>.json
//   - <promise>DONE</promise> 信号: AI 输出表示故事完成
//   - 复用 fm-cli 接力: 故事间用 HandoffPackage 传递上下文
//
// 用法:
//   /ralph <task>          — 把 task 转成 PRD 并自主循环执行
//   /ralph status          — 查看当前 ralph 进度
//   /ralph stop            — 停止当前 ralph 循环
//   /ralph resume <id>     — 恢复中断的 ralph 会话
// ════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execSync } from 'node:child_process';
import { createClient } from '../core/api-client.ts';

// ─── 类型 ──────────────────────────────────────────────────
export interface RalphStory {
  id: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];  // 可机械验证的标准
  priority: number;              // 1=最高
  status: 'pending' | 'doing' | 'done' | 'failed';
  attempts: number;
  lastError?: string;
}

export interface RalphPrd {
  version: number;
  task: string;                  // 原始用户任务
  stories: RalphStory[];
  createdAt: number;
}

export interface RalphSession {
  id: string;
  prd: RalphPrd;
  currentStoryIdx: number;
  iteration: number;
  maxIterations: number;
  /** 预算上限（单位：元，人民币）。0 = 无限制 */
  maxCost: number;
  /** 已消耗成本（单位：元，由 cost-tracker 累加） */
  costAccumulated: number;
  status: 'planning' | 'running' | 'paused' | 'done' | 'failed';
  startedAt: number;
  updatedAt: number;
  workdir: string;
  log: RalphLogEntry[];
}

export interface RalphLogEntry {
  time: number;
  iteration: number;
  storyId: string;
  event: 'start' | 'implement' | 'verify' | 'pass' | 'fail' | 'done';
  message: string;
}

// ─── 路径 ──────────────────────────────────────────────────
function ralphDir(): string {
  return join(homedir(), '.fm-cli', 'ralph');
}
function sessionPath(id: string): string {
  return join(ralphDir(), `${id}.json`);
}

function ensureDir(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

// ─── PRD 生成（调 AI 把任务拆成可验证故事） ──────────────────
export async function generatePrd(task: string, maxStories = 8): Promise<RalphPrd> {
  const api = await createClient();
  const prompt = `你是资深产品经理。把以下任务拆成 ${maxStories} 个以内的用户故事，每个故事必须有可机械验证的验收标准（如"测试通过"、"lint 无错"、"build 成功"）。

任务: ${task}

输出严格 JSON:
{
  "stories": [
    {
      "title": "简短标题",
      "description": "详细描述要实现什么",
      "acceptanceCriteria": ["npm test 通过", "tsc --noEmit 无错"],
      "priority": 1
    }
  ]
}

要求:
- 故事按优先级排序（1 最高）
- 验收标准必须可机械验证（命令行能跑）
- 每个故事独立可完成
- 不超过 ${maxStories} 个故事`;

  const resp = await api.chat({
    model: '',
    system: '你是产品经理，输出严格 JSON。',
    messages: [{ role: 'user', content: prompt }],
    max_tokens: 2000,
  });

  let stories: RalphStory[] = [];
  try {
    const text = resp.text.trim();
    const fenceMatch = text.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
    const jsonStr = fenceMatch ? fenceMatch[1] : text;
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed.stories)) {
      stories = parsed.stories.map((s: any, i: number) => ({
        id: `s-${i + 1}`,
        title: s.title ?? `故事 ${i + 1}`,
        description: s.description ?? '',
        acceptanceCriteria: Array.isArray(s.acceptanceCriteria) ? s.acceptanceCriteria : [],
        priority: s.priority ?? i + 1,
        status: 'pending' as const,
        attempts: 0,
      }));
    }
  } catch {}

  // 兜底：至少 1 个故事
  if (stories.length === 0) {
    stories = [{
      id: 's-1',
      title: '完成任务',
      description: task,
      acceptanceCriteria: ['tsc --noEmit 无错'],
      priority: 1,
      status: 'pending',
      attempts: 0,
    }];
  }

  return {
    version: 1,
    task,
    stories,
    createdAt: Date.now(),
  };
}

// ─── 会话管理 ──────────────────────────────────────────────
export function saveSession(s: RalphSession): void {
  ensureDir(ralphDir());
  s.updatedAt = Date.now();
  writeFileSync(sessionPath(s.id), JSON.stringify(s, null, 2), 'utf-8');
}

export function loadSession(id: string): RalphSession | null {
  try {
    const p = sessionPath(id);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf-8'));
  } catch {
    return null;
  }
}

export function listSessions(): RalphSession[] {
  try {
    const dir = ralphDir();
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f: string) => f.endsWith('.json'))
      .map((f: string) => loadSession(f.replace('.json', '')))
      .filter((s: RalphSession | null): s is RalphSession => s !== null)
      .sort((a: RalphSession, b: RalphSession) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function createSession(
  prd: RalphPrd,
  workdir: string,
  maxIterations = 30,
  maxCost = 0,
): RalphSession {
  const id = `r-${Date.now().toString(36)}`;
  const session: RalphSession = {
    id,
    prd,
    currentStoryIdx: 0,
    iteration: 0,
    maxIterations,
    maxCost,
    costAccumulated: 0,
    status: 'running',
    startedAt: Date.now(),
    updatedAt: Date.now(),
    workdir,
    log: [],
  };
  saveSession(session);
  return session;
}

// ─── 机械验证 ──────────────────────────────────────────────
export interface VerifyResult {
  passed: boolean;
  results: { criterion: string; passed: boolean; output: string }[];
}

export function verifyStory(story: RalphStory, workdir: string): VerifyResult {
  const results = story.acceptanceCriteria.map(criterion => {
    // 把验收标准解析成命令
    // 支持的格式:
    //   "npm test 通过" → npm test
    //   "tsc --noEmit 无错" → tsc --noEmit
    //   "build 成功" → npm run build
    const cmd = parseCriterionToCommand(criterion);
    if (!cmd) {
      return { criterion, passed: false, output: `无法解析为命令: ${criterion}` };
    }
    try {
      const output = execSync(cmd, {
        cwd: workdir,
        encoding: 'utf-8',
        timeout: 60_000,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return { criterion, passed: true, output: output.slice(0, 500) };
    } catch (e: any) {
      const out = (e?.stdout ?? '') + (e?.stderr ?? '');
      return { criterion, passed: false, output: out.slice(0, 500) || e?.message || '失败' };
    }
  });

  return {
    passed: results.every(r => r.passed),
    results,
  };
}

function parseCriterionToCommand(criterion: string): string | null {
  const c = criterion.toLowerCase().trim();
  // 常见模式
  if (/npm\s+test|npm\s+run\s+test/.test(c)) return 'npm test';
  if (/tsc|--noEmit|类型检查/.test(c)) return 'npx tsc --noEmit';
  if (/npm\s+run\s+build|build\s+成功|构建成功/.test(c)) return 'npm run build';
  if (/npm\s+run\s+lint|eslint|lint\s*无错/.test(c)) return 'npm run lint';
  if (/pytest/.test(c)) return 'pytest';
  if (/cargo\s+test/.test(c)) return 'cargo test';
  if (/go\s+test/.test(c)) return 'go test';
  // 直接是命令
  if (/^[a-z]/.test(criterion) && /\s/.test(criterion)) return criterion.split(/\s+/).slice(0, 5).join(' ');
  return null;
}

// ─── 检测 <promise>DONE</promise> 信号 ──────────────────────
export function extractPromise(text: string): string | null {
  const m = text.match(/<promise>([^<]+)<\/promise>/i);
  return m ? m[1].trim() : null;
}

// ─── 日志 ──────────────────────────────────────────────────
export function logEvent(
  session: RalphSession,
  storyId: string,
  event: RalphLogEntry['event'],
  message: string,
): void {
  session.log.push({
    time: Date.now(),
    iteration: session.iteration,
    storyId,
    event,
    message,
  });
  // 保留最近 200 条
  if (session.log.length > 200) {
    session.log = session.log.slice(-200);
  }
  saveSession(session);
}

// ─── 选择下一个待办故事 ────────────────────────────────────
export function pickNextStory(session: RalphSession): RalphStory | null {
  const pending = session.prd.stories
    .filter(s => s.status === 'pending' || s.status === 'failed')
    .sort((a, b) => a.priority - b.priority);
  return pending[0] ?? null;
}

// ─── 构建给 agent 的故事 prompt ─────────────────────────────
export function buildStoryPrompt(session: RalphSession, story: RalphStory): string {
  const remaining = session.prd.stories.filter(s => s.status === 'pending').length;
  return `# Ralph 自主循环 · 故事 ${story.id}

## 当前任务
${session.prd.task}

## 本故事
**${story.title}**
${story.description}

## 验收标准（必须全部通过）
${story.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}

## 进度
- 迭代: ${session.iteration}/${session.maxIterations}
- 剩余故事: ${remaining}
- 工作目录: ${session.workdir}

## 要求
1. 实现这个故事
2. 跑验收标准对应的命令，确保全部通过
3. 完成后输出 <promise>DONE</promise>
4. 失败了也输出 <promise>FAIL: 原因</promise>

完成或放弃本故事后，循环会自动进入下一个故事。`;
}
