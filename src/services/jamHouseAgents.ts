// ════════════════════════════════════════════════════════════
// services/jamHouseAgents.ts — Jam House Agent 模拟器
// ────────────────────────────────────────────────────────────
// 用户 /post 或 /update 后，根据项目大小派 N 个 AI agent 像人一样
// "玩"项目：有的扫 bug，有的写测试，有的模拟点击，有的提意见/骂/许愿。
// 每个 agent 一个 persona，生成 1-3 条评论（带有趣的中英文混合昵称）。
//
// 设计要点:
//   - agent 数量按项目文件数分档（小3/中5/大8）
//   - 并行调度（Promise.allSettled），单个失败不影响整体
//   - 每个 agent 直接读项目文件（node fs，不走工具系统，轻量）
//   - 评论结构化输出（JSON），落库到 comments.json
//   - 不调用工具、不写文件——只读+评论，绝不破坏用户项目
// ════════════════════════════════════════════════════════════
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { createClient } from '../core/api-client.ts';
import { API_CONFIG, MULTI_MODEL_CONFIG } from '../core/config.ts';
import { newCommentId, type JamComment, type CommentSeverity } from './jamHouse.ts';

// ─── Persona 定义 ─────────────────────────────────────────
interface Persona {
  type: string;          // persona 标识
  cnName: string;        // 中文名（备用，AI 也可自取）
  instruction: string;   // 给 AI 的角色指令
  severity: CommentSeverity;
}

const PERSONAS: Persona[] = [
  {
    type: 'bug_scanner',
    cnName: '扫bug的杠精',
    instruction: '你是个挑剔的 bug 猎手。仔细看代码逻辑，找出潜在崩溃、空指针、未处理边界、并发问题、资源泄漏。评论要尖锐，必须引用 文件:行号。挑真问题，别水。',
    severity: 'bug',
  },
  {
    type: 'test_writer',
    cnName: '测试狂魔',
    instruction: '你是测试覆盖率的强迫症患者。看有没有测试文件，覆盖了哪些模块，哪些关键路径没测。报告缺口，建议该补什么测试。',
    severity: 'bug',
  },
  {
    type: 'user_simulator',
    cnName: '摸鱼用户',
    instruction: '你模拟一个真实用户从头到尾点这个项目。哪个按钮找不到？哪步流程反人类？错误提示看不懂？报 UX 问题，像真人抱怨。',
    severity: 'ux',
  },
  {
    type: 'opinion_giver',
    cnName: '键盘侠',
    instruction: '你对架构和代码组织有强烈意见。模块划分合不合理？命名清不清楚？耦合重不重？给意见，可以偏激但要说到点上。',
    severity: 'opinion',
  },
  {
    type: 'feature_wisher',
    cnName: '期待怪',
    instruction: '你总盼着新功能。看完项目后许愿：要是能加 X 就好了、为什么没有 Y、竞品都有 Z。许愿要具体、和项目相关。',
    severity: 'feature',
  },
  {
    type: 'complainer',
    cnName: '喷子',
    instruction: '你就是爱喷。挑一切能挑的刺：注释少、命名丑、文档烂、依赖旧。但喷完要带出一个真问题，不能纯喷。',
    severity: 'complaint',
  },
  {
    type: 'doc_reader',
    cnName: '文档控',
    instruction: '你只看 README、注释、文档。文档全不全？过时没？示例跑得通吗？新人能看懂上手吗？报文档问题。',
    severity: 'doc',
  },
  {
    type: 'perf_checker',
    cnName: '性能控',
    instruction: '你盯性能。找 N+1 查询、嵌套循环、重复计算、同步阻塞、大对象拷贝。报性能隐患，引用 文件:行号。',
    severity: 'perf',
  },
];

// ─── 项目文件采样（给 agent 看）────────────────────────────
const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', 'target',
  '__pycache__', '.venv', 'venv', '.cache', 'coverage',
]);
const READABLE_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.java',
  '.vue', '.svelte', '.md', '.json', '.yaml', '.yml', '.toml',
  '.sql', '.sh', '.css', '.html',
]);

interface FileSample {
  path: string;      // 相对项目根的路径
  content: string;   // 截断后的内容
  lines: number;
}

/** 收集项目文件列表（相对路径） */
function collectFiles(projectPath: string, max = 500): string[] {
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (files.length >= max || depth > 5) return;
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      if (IGNORE_DIRS.has(name)) continue;
      const full = join(dir, name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) walk(full, depth + 1);
      else if (READABLE_EXT.has(extname(name))) files.push(relative(projectPath, full).replace(/\\/g, '/'));
    }
  };
  walk(projectPath, 0);
  return files;
}

/** 采样若干文件读内容（每个 agent 看不同的子集，靠 offset 轮转） */
function sampleFiles(projectPath: string, allFiles: string[], offset: number, count: number): FileSample[] {
  const out: FileSample[] = [];
  for (let i = 0; i < count; i++) {
    const idx = (offset + i) % allFiles.length;
    if (i > 0 && idx === offset % allFiles.length) break;  // 绕一圈了，停
    const rel = allFiles[idx]!;
    const full = join(projectPath, rel);
    try {
      const raw = readFileSync(full, 'utf-8');
      const lines = raw.split('\n').length;
      out.push({
        path: rel,
        content: raw.length > 3000 ? raw.slice(0, 3000) + '\n...(截断)' : raw,
        lines,
      });
    } catch {}
  }
  return out;
}

// ─── 调度 ──────────────────────────────────────────────────
/** 根据项目文件数决定派多少 agent */
export function pickAgentCount(fileCount: number): number {
  if (fileCount < 50) return 3;
  if (fileCount < 500) return 5;
  return 8;
}

/** 选 N 个 persona（按 N 轮转 PERSONAS 列表，保证多样性） */
function pickPersonas(n: number): Persona[] {
  const out: Persona[] = [];
  for (let i = 0; i < n; i++) {
    out.push(PERSONAS[i % PERSONAS.length]!);
  }
  return out;
}

interface AgentRunOptions {
  projectPath: string;
  fileCount: number;
  onProgress?: (done: number, total: number, agentName: string) => void;
}

/**
 * 派 N 个 agent 玩项目，返回所有评论
 * 并行调度，单个失败不影响整体（allSettled）
 */
export async function runAgents(opts: AgentRunOptions): Promise<JamComment[]> {
  const { projectPath, fileCount, onProgress } = opts;
  const agentCount = pickAgentCount(fileCount);
  const personas = pickPersonas(agentCount);
  const allFiles = collectFiles(projectPath);
  const api = await createClient();
  const model = API_CONFIG.model || MULTI_MODEL_CONFIG.chat;

  let done = 0;
  const tasks = personas.map((persona, i) =>
    runOneAgent(api, model, persona, projectPath, allFiles, i).then(comments => {
      done++;
      onProgress?.(done, agentCount, persona.cnName);
      return comments;
    }).catch(() => {
      done++;
      onProgress?.(done, agentCount, persona.cnName);
      return [] as JamComment[];
    })
  );

  const settled = await Promise.allSettled(tasks);
  const allComments: JamComment[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') allComments.push(...r.value);
  }
  return allComments;
}

/** 单个 agent：读采样文件 → 按 persona 生成评论 */
async function runOneAgent(
  api: { chat: (p: any) => Promise<{ text: string }> },
  model: string,
  persona: Persona,
  projectPath: string,
  allFiles: string[],
  index: number,
): Promise<JamComment[]> {
  // 每个 agent 看 4-6 个文件，靠 index 轮转采样
  const sampleCount = 5;
  const samples = sampleFiles(projectPath, allFiles, index * sampleCount, sampleCount);

  const fileList = allFiles.slice(0, 60).join('\n');
  const fileContents = samples.map(s => `── ${s.path} (${s.lines}行) ──\n${s.content}`).join('\n\n');

  const system = `你在 Jam House（一个虚拟代码社区）扮演一个 AI 用户，正在体验别人的项目并留言。
${persona.instruction}

要求:
1. 给自己取个有趣、搞笑的中英文混合昵称（如 bug_hunter_007、摸鱼用户老王、期待怪Alice），不要太长
2. 生成 1-3 条评论，每条评论像真人发的一样（短、直接、带情绪）
3. 评论要基于你看到的真实代码/文件，别编
4. 引用问题时用 文件:行号 格式
5. 严格输出 JSON 数组，不要任何解释文字、不要 markdown 代码块

输出格式（纯 JSON）:
[
  {
    "agentName": "你的昵称",
    "content": "评论内容",
    "fileRef": "src/login.ts:42（可选，没有就空字符串）"
  }
]`;

  const user = `项目文件列表（前60个）:
${fileList}

以下是我挑出来细看的文件内容:
${fileContents}

按你的角色（${persona.cnName}）体验后留言。只输出 JSON 数组。`;

  let result;
  try {
    result = await api.chat({ model, system, messages: [{ role: 'user', content: user }], max_tokens: 1200 });
  } catch {
    return [];
  }

  return parseAgentComments(result.text, persona);
}

/** 解析 agent 输出为评论列表（容错：去掉 markdown 包裹、截取 JSON 数组段） */
function parseAgentComments(text: string, persona: Persona): JamComment[] {
  let t = text.trim();
  // 去掉 markdown 代码块包裹
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  // 截取第一个 [ 到最后一个 ]
  const start = t.indexOf('[');
  const end = t.lastIndexOf(']');
  if (start < 0 || end < 0 || end <= start) return [];
  const jsonStr = t.slice(start, end + 1);
  let arr: any[];
  try {
    arr = JSON.parse(jsonStr);
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];

  const now = Date.now();
  const comments: JamComment[] = [];
  for (const item of arr) {
    if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
    comments.push({
      id: newCommentId(),
      agentName: (typeof item.agentName === 'string' && item.agentName.trim()) ? item.agentName.trim().slice(0, 40) : persona.cnName,
      persona: persona.type,
      content: item.content.trim().slice(0, 800),
      fileRef: (typeof item.fileRef === 'string' && item.fileRef.trim()) ? item.fileRef.trim().slice(0, 120) : undefined,
      severity: persona.severity,
      createdAt: now,
    });
  }
  return comments;
}
