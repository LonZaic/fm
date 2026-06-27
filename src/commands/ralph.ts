// ════════════════════════════════════════════════════════════
// /ralph — Ralph 自主循环模式
// ────────────────────────────────────────────────────────────
// 融合 ralph-loop 思想:
//   /ralph <task>     生成 PRD + 自主循环执行
//   /ralph status     查看当前进度
//   /ralph stop       停止循环
//   /ralph list       列出所有 ralph 会话
//   /ralph resume <id> 恢复会话
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  generatePrd, createSession, loadSession, listSessions,
  pickNextStory, verifyStory, buildStoryPrompt, extractPromise,
  logEvent, saveSession, type RalphSession,
} from '../services/ralphService.ts';

// 全局当前 ralph 会话（进程级）
let currentRalph: RalphSession | null = null;
let ralphRunning = false;

export const ralphCommand: CommandDef = {
  name: 'ralph',
  description: 'Ralph 自主循环: PRD驱动+机械验证+干净上下文',
  aliases: ['ralph-loop', 'rl'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? '';

    // /ralph status — 查看当前进度
    if (sub === 'status' || sub === 's') {
      if (!currentRalph) {
        ctx.store?.addSystemCard('无运行中的 Ralph 会话\n用 /ralph <task> 启动');
        return;
      }
      const s = currentRalph;
      const stories = s.prd.stories.map(st =>
        `  ${st.status === 'done' ? '✓' : st.status === 'doing' ? '▸' : st.status === 'failed' ? '✗' : '○'} ${st.id} ${st.title}`
      ).join('\n');
      const costLine = s.maxCost > 0
        ? `\n成本: ¥${s.costAccumulated.toFixed(4)} / ¥${s.maxCost.toFixed(2)} (${(s.costAccumulated / s.maxCost * 100).toFixed(1)}%)`
        : `\n成本: ¥${s.costAccumulated.toFixed(4)}（无限制）`;
      ctx.store?.addSystemCard(
        `Ralph 会话 ${s.id}\n` +
        `状态: ${s.status} · 迭代 ${s.iteration}/${s.maxIterations}${costLine}\n` +
        `任务: ${s.prd.task}\n` +
        `故事:\n${stories}`
      );
      return;
    }

    // /ralph stop — 停止
    if (sub === 'stop' || sub === 'cancel') {
      if (!currentRalph) {
        ctx.store?.addSystemCard('无运行中的 Ralph 会话');
        return;
      }
      currentRalph.status = 'paused';
      saveSession(currentRalph);
      ralphRunning = false;
      process.emit('fm:ralph-stop' as any, {});  // 通知 App 卸载成本累加器
      ctx.store?.addSystemCard(`Ralph 已暂停 · ${currentRalph.id}\n用 /ralph resume ${currentRalph.id} 恢复`);
      currentRalph = null;
      return;
    }

    // /ralph list — 列出所有会话
    if (sub === 'list' || sub === 'ls') {
      const sessions = listSessions();
      if (sessions.length === 0) {
        ctx.store?.addSystemCard('暂无 Ralph 会话');
        return;
      }
      const lines = sessions.map(s => {
        const done = s.prd.stories.filter(st => st.status === 'done').length;
        return `  ${s.id} · ${s.status} · ${done}/${s.prd.stories.length} · ${s.prd.task.slice(0, 40)}`;
      });
      ctx.store?.addSystemCard(`Ralph 会话 (${sessions.length}):\n${lines.join('\n')}`);
      return;
    }

    // /ralph resume <id>
    if (sub === 'resume' || sub === 'r') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addSystemCard('用法: /ralph resume <id>');
        return;
      }
      const s = loadSession(id);
      if (!s) {
        ctx.store?.addSystemCard(`未找到会话: ${id}`);
        return;
      }
      currentRalph = s;
      s.status = 'running';
      saveSession(s);
      ctx.store?.addSystemCard(`恢复 Ralph · ${s.id}\n继续执行剩余故事...`);
      // 注入继续信号
      ctx.injectMessage?.(`/ralph-continue`);
      return;
    }

    // /ralph-continue — 内部信号，继续下一个故事
    if (sub === 'ralph-continue' || sub === 'continue') {
      if (!currentRalph || !ralphRunning) return;
      await runNextStory(ctx);
      return;
    }

    // /ralph <task> — 启动新循环（支持 --max-cost 预算）
    // 示例: /ralph 重构登录模块
    //       /ralph 重构登录模块 --max-cost 5
    //       /ralph 重构登录模块 --max-cost 5.5
    const rawArgs = [...ctx.args];
    let maxCost = 0;  // 0 = 无限制
    const costIdx = rawArgs.findIndex(a => a === '--max-cost' || a === '--budget');
    if (costIdx >= 0) {
      const val = rawArgs[costIdx + 1];
      const n = parseFloat(val || '');
      if (!isNaN(n) && n > 0) {
        maxCost = n;
        rawArgs.splice(costIdx, 2);  // 移除 --max-cost 和值
      } else {
        ctx.store?.addErrorCard(`--max-cost 值无效: ${val}\n用法: /ralph <task> --max-cost 5`);
        return;
      }
    }

    const task = rawArgs.join(' ').trim();
    if (!task) {
      ctx.store?.addSystemCard(
        'Ralph 自主循环模式\n\n' +
        '用法:\n' +
        '  /ralph <task>                  生成 PRD + 自主循环执行\n' +
        '  /ralph <task> --max-cost 5     设置预算上限（元），超限自动停\n' +
        '  /ralph status                  查看当前进度\n' +
        '  /ralph stop                    停止循环\n' +
        '  /ralph list                    列出所有会话\n' +
        '  /ralph resume <id>             恢复会话\n\n' +
        '原理: PRD驱动 + 干净上下文 + 机械验证 + <promise>DONE</promise>\n' +
        '预算: --max-cost 超过额度自动停止，防烧钱'
      );
      return;
    }

    if (currentRalph && ralphRunning) {
      ctx.store?.addSystemCard(`已有 Ralph 在运行 · ${currentRalph.id}\n用 /ralph stop 停止后再启动新任务`);
      return;
    }

    // 启动新 ralph
    const budgetHint = maxCost > 0 ? `\n预算: ¥${maxCost.toFixed(2)}` : '';
    ctx.store?.addSystemCard(`Ralph 启动中...\n任务: ${task}${budgetHint}\n正在生成 PRD...`);
    try {
      const prd = await generatePrd(task);
      const workdir = process.cwd();
      currentRalph = createSession(prd, workdir, 30, maxCost);
      ralphRunning = true;
      process.emit('fm:ralph-story-start' as any, { session: currentRalph, story: null });  // 通知 App 挂载成本累加器

      const storyLines = prd.stories.map((s, i) =>
        `  ${i + 1}. [P${s.priority}] ${s.title} — ${s.acceptanceCriteria.length} 个验收标准`
      ).join('\n');
      ctx.store?.addSystemCard(
        `PRD 已生成 · ${prd.stories.length} 个故事\n${storyLines}\n\n开始自主循环...` +
        (maxCost > 0 ? `\n⚠️ 预算 ¥${maxCost.toFixed(2)}，超限自动停` : '')
      );

      // 进入循环
      await runNextStory(ctx);
    } catch (e: any) {
      ctx.store?.addSystemCard(`Ralph 启动失败: ${e?.message || e}`);
    }
  },
};

// ─── 循环核心: 执行下一个故事 ──────────────────────────────
async function runNextStory(ctx: CommandContext) {
  if (!currentRalph) return;
  const session = currentRalph;

  // 检查终止条件 1：达到最大迭代
  if (session.iteration >= session.maxIterations) {
    session.status = 'failed';
    saveSession(session);
    ralphRunning = false;
    currentRalph = null;
    ctx.store?.addSystemCard(`Ralph 终止 · 达到最大迭代 ${session.maxIterations}`);
    return;
  }

  // 检查终止条件 2：超过预算（防烧钱）
  if (session.maxCost > 0 && session.costAccumulated >= session.maxCost) {
    session.status = 'failed';
    saveSession(session);
    ralphRunning = false;
    currentRalph = null;
    ctx.store?.addSystemCard(
      `Ralph 终止 · 预算耗尽\n` +
      `已花费 ¥${session.costAccumulated.toFixed(4)} / 预算 ¥${session.maxCost.toFixed(2)}\n` +
      `用 /ralph resume ${session.id} --max-cost <新预算> 可提高预算继续`
    );
    return;
  }

  const story = pickNextStory(session);
  if (!story) {
    // 所有故事完成
    session.status = 'done';
    saveSession(session);
    ralphRunning = false;
    const doneCount = session.prd.stories.filter(s => s.status === 'done').length;
    ctx.store?.addSystemCard(
      `Ralph 完成 · 所有故事已交付\n` +
      `完成: ${doneCount}/${session.prd.stories.length} · 迭代: ${session.iteration}`
    );
    currentRalph = null;
    return;
  }

  // 标记进行中
  session.iteration += 1;
  story.status = 'doing';
  story.attempts += 1;
  logEvent(session, story.id, 'start', `开始故事: ${story.title}`);

  const prompt = buildStoryPrompt(session, story);
  ctx.store?.addSystemCard(
    `Ralph · 迭代 ${session.iteration}/${session.maxIterations}\n` +
    `故事 ${story.id}: ${story.title}\n` +
    `第 ${story.attempts} 次尝试`
  );

  // 注入给主 agent 执行
  // 主 agent 完成后，会调用 /ralph-continue 信号（通过 promise 检测）
  // 这里通过 injectMessage 触发，主 agent 跑完后会回到 handleSubmit
  // 我们需要在 agent 完成后检测 <promise> 并验证
  // 简化: 注入故事 prompt，agent 跑完后，App 检测 promise 信号
  process.emit('fm:ralph-story-start' as any, { session, story });
  ctx.injectMessage?.(prompt);
}

// ─── 检测 agent 输出里的 <promise> 信号 ────────────────────
// 由 App.tsx 在 agent 完成后调用
export async function handleRalphPromise(agentText: string): Promise<void> {
  if (!currentRalph || !ralphRunning) return;
  const session = currentRalph;
  const promise = extractPromise(agentText);

  const story = session.prd.stories.find(s => s.status === 'doing');
  if (!story) return;

  if (promise?.toUpperCase().startsWith('DONE')) {
    // 跑机械验证
    logEvent(session, story.id, 'verify', '开始机械验证');
    const result = verifyStory(story, session.workdir);

    if (result.passed) {
      story.status = 'done';
      story.lastError = undefined;
      logEvent(session, story.id, 'pass', '所有验收标准通过');
      const lines = result.results.map(r => `  ${r.passed ? '✓' : '✗'} ${r.criterion}`).join('\n');
      // 通知 store
      process.emit('fm:ralph-story-done' as any, {
        sessionId: session.id,
        storyId: story.id,
        passed: true,
        verify: lines,
      });
    } else {
      story.status = 'failed';
      story.lastError = result.results.find(r => !r.passed)?.output;
      logEvent(session, story.id, 'fail', `验证失败: ${story.lastError}`);
      process.emit('fm:ralph-story-done' as any, {
        sessionId: session.id,
        storyId: story.id,
        passed: false,
        verify: result.results.map(r => `  ${r.passed ? '✓' : '✗'} ${r.criterion}`).join('\n'),
      });
    }
    saveSession(session);
    // 继续下一个故事（通过注入信号）
    setTimeout(() => {
      process.emit('fm:ralph-continue' as any, {});
    }, 500);
  } else if (promise?.toUpperCase().startsWith('FAIL')) {
    story.status = 'failed';
    story.lastError = promise;
    logEvent(session, story.id, 'fail', `AI 报告失败: ${promise}`);
    saveSession(session);
    setTimeout(() => {
      process.emit('fm:ralph-continue' as any, {});
    }, 500);
  }
  // 没有 promise 信号 → 等待用户手动 /ralph continue 或下次注入
}

/** 当前 ralph 是否在运行 */
export function isRalphRunning(): boolean {
  return ralphRunning;
}

/** 获取当前 ralph 会话 */
export function getCurrentRalph(): RalphSession | null {
  return currentRalph;
}
