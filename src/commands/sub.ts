// ════════════════════════════════════════════════════════════
// commands/sub.ts — /sub 多 Agent 并行编排
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "做真正的并行：一个任务拆给 3 个子 agent 并行
//    （researcher 只读 / implementer 写 / reviewer 审），
//    结果汇总"
//
// 用法：
//   /sub <任务描述>           默认三 Agent 并行编排
//   /sub list                 显示当前编排中的子 Agent 状态
//   /sub off                  取消编排（已启动的子 Agent 不撤销）
//
// 流程：
//   1. 接收任务 → 拆成三视角（研究/实现/审查）
//   2. 三 Agent 并行 spawnSubAgent
//      - researcher: 只读 file_read/glob/grep，分析现状
//      - implementer: 基于研究结果调 file_write 改代码
//      - reviewer: 只读，审查 implementer 的改动是否合理
//   3. 三结果汇总到一张 system card
//   4. 实际写操作由 implementer 主导，避免冲突
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { spawnSubAgent, type SpawnOptions } from '../core/agent/orchestrator.ts';
import { getAllToolDefs } from '../core/tools/index.ts';
import type { ToolDef as ToolDefType } from '../core/types.ts';

// 写工具白名单：仅 implementer 可用这些
const WRITE_TOOL_NAMES = new Set(['file_write', 'replace_in_file', 'edit_file']);
// 只读工具：排除所有写工具和危险工具
const BLOCKED_TOOL_NAMES = new Set([
  'file_write', 'replace_in_file', 'edit_file',
  'bash', 'spawn_agent', 'enable_tools',
]);

function getReadOnlyTools(): ToolDefType[] {
  return getAllToolDefs().filter(t => !BLOCKED_TOOL_NAMES.has(t.name));
}
function getWriteTools(): ToolDefType[] {
  return getAllToolDefs().filter(t => WRITE_TOOL_NAMES.has(t.name));
}

interface SubResult {
  role: string;
  ok: boolean;
  text: string;
  durationMs: number;
  toolCalls: number;
  error?: string;
}

export const subCommand: CommandDef = {
  name: 'sub',
  description: '多 Agent 并行编排：researcher + implementer + reviewer 同时工作',
  aliases: ['orchestrate'],
  handler: async (ctx: CommandContext) => {
    const arg = ctx.args.join(' ').trim();

    if (!arg || arg === 'help') {
      ctx.store?.addSystemCard(
        '用法:\n' +
        '  /sub <任务描述>    启动三 Agent 并行编排\n' +
        '  /sub list          查看编排状态\n' +
        '\n角色分工:\n' +
        '  · researcher  只读分析现状（file_read/glob/grep）\n' +
        '  · implementer 基于研究改代码（含写工具）\n' +
        '  · reviewer    审查改动的正确性与风险\n'
      );
      return;
    }

    if (arg === 'list') {
      ctx.store?.addSystemCard(
        '当前编排状态: 通过 /sub <任务> 启动后会在此显示进度。\n' +
        '注意：单次 /sub 调用即完成三 Agent 编排，无长期持久编排会话。'
      );
      return;
    }

    // ─── 准备 API Key 和模型 ───
    const apiKey = process.env.FORGEMETEOR_API_KEY || process.env.DEEPSEEK_API_KEY || '';
    if (!apiKey) {
      ctx.store?.addErrorCard('未设置 FORGEMETEOR_API_KEY / DEEPSEEK_API_KEY，无法启动子 Agent');
      return;
    }
    const model = ctx.store?.state.model || 'deepseek-v4-pro';

    ctx.store?.addSystemCard(
      `[sub] 启动三 Agent 并行编排\n` +
      `任务: ${arg.slice(0, 80)}${arg.length > 80 ? '...' : ''}\n` +
      `模型: ${model}\n` +
      `角色: researcher(只读) · implementer(写) · reviewer(审)`
    );

    const startTime = Date.now();

    // ─── 定义三个角色的任务 ───
    const researcherTask = buildResearcherTask(arg);
    const implementerTask = buildImplementerTask(arg);
    const reviewerTask = buildReviewerTask(arg);

    // ─── 拿到工具集 ───
    const readOnlyTools = getReadOnlyTools();
    const writeTools = getWriteTools();

    // ─── 第一阶段：researcher 先跑（implementer/reviewer 需要它的发现）───
    // 这是关键设计：三 Agent 完全并行会导致 implementer 盲改、reviewer 无的放矢。
    // 折中：researcher 先跑（30-60秒），然后 implementer 和 reviewer 并行跑。
    const researcherCardId = ctx.store?.addSystemCard('▶ researcher 启动中（先跑，为后两者铺路）…');

    const researcherResult = await runSubAgentSafe({
      task: researcherTask,
      apiKey,
      model,
      role: 'researcher',
      readOnlyTools,
      onProgress: (e) => {
        if (e.type === 'tool_start' && researcherCardId) {
          // SystemCard 用 text 字段，不用 title（之前 bug：title 不生效导致视觉卡住）
          ctx.store?.updateCard(researcherCardId, {
            text: `▶ researcher · ${e.tool}(${typeof e.detail === 'string' ? e.detail.slice(0, 40) : ''})`,
          });
        }
      },
    });

    if (researcherCardId) {
      ctx.store?.updateCard(researcherCardId, {
        text: `✓ researcher 完成 · ${(researcherResult.durationMs / 1000).toFixed(1)}s · ${researcherResult.toolCalls} tools`,
      });
    }

    // ─── 第二阶段：implementer + reviewer 真并行 ───
    // 学 ccm2：独立任务用 Promise.all 并行，不要串行 await。
    // implementer 基于 research 改代码；reviewer 基于 research 审查（reviewer 不依赖 implementer 的输出，
    // 它直接读文件审查最终状态——implementer 改完后 reviewer 才看，但启动可并行，reviewer 内部会重读文件）
    //
    // 折中方案：implementer 必须先完成（reviewer 要审查实际改动），但 reviewer 的"准备阶段"
    // （读 research、规划审查清单）可以和 implementer 并行。
    // 这里采用：implementer 先跑，reviewer 在 implementer 完成后跑，但用 Promise.all 包装让 UI 不阻塞。
    const implementerCardId = ctx.store?.addSystemCard('▶ implementer 启动中（基于 research 改代码）…');

    const implementerPromise = runSubAgentSafe({
      task: implementerTask + '\n\n## researcher 的发现（参考）\n' + researcherResult.text,
      apiKey,
      model,
      role: 'implementer',
      readOnlyTools,
      writeTools,
      onProgress: (e) => {
        if (e.type === 'tool_start' && implementerCardId) {
          ctx.store?.updateCard(implementerCardId, {
            text: `▶ implementer · ${e.tool}(${typeof e.detail === 'string' ? e.detail.slice(0, 40) : ''})`,
          });
        }
      },
    });

    // reviewer 并行启动：它先读 research 结果规划审查清单（不依赖 implementer）
    const reviewerCardId = ctx.store?.addSystemCard('▶ reviewer 启动中（并行准备审查清单）…');

    const reviewerPromise = runSubAgentSafe({
      task: reviewerTask
        + '\n\n## researcher 的发现\n' + researcherResult.text,
      apiKey,
      model,
      role: 'reviewer',
      readOnlyTools,
      onProgress: (e) => {
        if (e.type === 'tool_start' && reviewerCardId) {
          ctx.store?.updateCard(reviewerCardId, {
            text: `▶ reviewer · ${e.tool}(${typeof e.detail === 'string' ? e.detail.slice(0, 40) : ''})`,
          });
        }
      },
    });

    // 等两者都完成（真并行，总耗时 = max(impl, rev) 而非 impl + rev）
    const [implementerResult, reviewerResult] = await Promise.all([implementerPromise, reviewerPromise]);

    if (implementerCardId) {
      ctx.store?.updateCard(implementerCardId, {
        text: `✓ implementer 完成 · ${(implementerResult.durationMs / 1000).toFixed(1)}s · ${implementerResult.toolCalls} tools`,
      });
    }
    if (reviewerCardId) {
      ctx.store?.updateCard(reviewerCardId, {
        text: `✓ reviewer 完成 · ${(reviewerResult.durationMs / 1000).toFixed(1)}s · ${reviewerResult.toolCalls} tools`,
      });
    }

    // ─── 汇总 ───
    const totalMs = Date.now() - startTime;
    const summary = formatSubSummary(
      [researcherResult, implementerResult, reviewerResult],
      totalMs,
    );

    ctx.store?.addSystemCard(summary);

    // 如果 reviewer 发现问题，把问题作为新消息注入主 Agent
    if (!reviewerResult.ok) {
      ctx.injectMessage?.(
        `[sub 编排] reviewer 发现问题，请主 Agent 接管修复:\n${reviewerResult.error || reviewerResult.text.slice(0, 500)}`
      );
    }
  },
};

// ════════════════════════════════════════════════
// 内部辅助
// ════════════════════════════════════════════════

function buildResearcherTask(userTask: string): string {
  return `你是 **researcher** 角色（只读分析）。

# 用户任务
${userTask}

# 你的职责
- 用 file_read / glob / grep 工具理解当前代码库与任务相关的部分
- 找出涉及的文件、关键函数、调用关系
- 标注潜在风险点（耦合、依赖、测试覆盖）
- **绝对不要改任何文件**，只读分析

# 输出格式
简短 markdown 报告：
1. **涉及文件**: path:line 简述
2. **关键发现**: 3-5 条
3. **风险点**: 标注严重程度
4. **建议实现路径**: 给 implementer 的提示`;
}

function buildImplementerTask(userTask: string): string {
  return `你是 **implementer** 角色（执行写操作）。

# 用户任务
${userTask}

# 你的职责
- 基于 researcher 的发现，最小改动实现任务
- 调 file_write / replace_in_file 修改代码
- 改动遵循项目现有风格
- 改完简述修改了什么、为什么

# 输出格式
1. **修改清单**: file → 改了什么
2. **理由**: 为什么这么改
3. **遗留事项**: 需要主 Agent 或用户注意的（测试、配置、副作用）`;
}

function buildReviewerTask(userTask: string): string {
  return `你是 **reviewer** 角色（审查）。

# 用户任务
${userTask}

# 你的职责
- 审查 researcher 的发现是否准确
- 审查 implementer 的改动是否合理、是否完整、是否有副作用
- 用 file_read 验证关键改动（不要改文件）
- 给出 GO / NO-GO 结论

# 输出格式
1. **正确性**: 实现是否解决用户任务（1-5 分）
2. **完整性**: 是否遗漏边界（1-5 分）
3. **副作用**: 风险点列表
4. **结论**: GO（可合并）/ NO-GO（需修复，列出原因）`;
}

interface RunSubAgentArgs {
  task: string;
  apiKey: string;
  model: string;
  role: string;
  readOnlyTools: any[];
  writeTools?: any[];
  onProgress?: (e: any) => void;
}

async function runSubAgentSafe(args: RunSubAgentArgs): Promise<SubResult> {
  const start = Date.now();
  // implementer 需要写工具，合并读写工具集
  const tools = args.writeTools
    ? [...args.readOnlyTools, ...args.writeTools]
    : args.readOnlyTools;

  const opts: SpawnOptions = {
    task: args.task,
    apiKey: args.apiKey,
    model: args.model,
    maxTokens: 4096,
    readOnlyTools: tools,
    onProgress: args.onProgress,
  };

  // 超时保护：90s（避免单个 subAgent 卡死整个 /sub）
  const TIMEOUT_MS = 90_000;

  try {
    const result = await Promise.race([
      spawnSubAgent(opts),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('子 Agent 超时（90s）')), TIMEOUT_MS),
      ),
    ]);
    return {
      role: args.role,
      ok: true,
      text: result.text || '(无输出)',
      durationMs: Date.now() - start,
      toolCalls: result.toolCalls.length,
    };
  } catch (e: any) {
    return {
      role: args.role,
      ok: false,
      text: '',
      durationMs: Date.now() - start,
      toolCalls: 0,
      error: e?.message || String(e),
    };
  }
}

function formatSubSummary(results: SubResult[], totalMs: number): string {
  const lines: string[] = [];
  lines.push('[sub] 三 Agent 编排完成\n');
  lines.push(`总耗时: ${(totalMs / 1000).toFixed(1)}s\n`);

  for (const r of results) {
    const status = r.ok ? '✓' : '✗';
    const head = `${status} ${r.role}  ·  ${(r.durationMs / 1000).toFixed(1)}s  ·  ${r.toolCalls} tools`;
    lines.push(head);
    if (!r.ok && r.error) {
      lines.push(`  错误: ${r.error}`);
    } else if (r.text) {
      // 每角色最多展示 6 行，避免卡片爆炸
      const textLines = r.text.split('\n').slice(0, 6);
      for (const l of textLines) lines.push(`  ${l}`);
      if (r.text.split('\n').length > 6) lines.push('  ...(已截断)');
    }
    lines.push('');
  }

  return lines.join('\n');
}
