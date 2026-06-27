// ════════════════════════════════════════════════════════════
// commands/workflow.ts — /workflow 切换工作流等级
// ════════════════════════════════════════════════════════════
// 三档（对齐 Claude Code 动态工作流思想）：
//   Rookie  — 单 agent 串行，最省钱，适合简单任务
//   Pro     — 并行 + Map-Reduce，中等花费，适合大任务拆分
//   Veteran — 动态工作流（AI 自主写 JS 脚本编排），最高花费，适合超复杂任务
//
// /workflow          → 弹出上下键选择器（带光波动画）
// /workflow 1|2|3    → 直接切到对应等级
// /workflow Rookie|Pro|Veteran → 按名字切换
// /workflow status   → 查看当前等级
// 再次输入 /workflow 关闭（回到默认 Rookie）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { WORKFLOW_LEVELS, type WorkflowLevel, type WorkflowLevelDef } from '../core/agent/dynamicWorkflow.ts';

/** 根据参数解析等级 */
function resolveLevel(arg: string): WorkflowLevel | null {
  const a = arg.toLowerCase().trim();
  if (a === '1' || a === 'rookie') return 1;
  if (a === '2' || a === 'pro') return 2;
  if (a === '3' || a === 'veteran') return 3;
  return null;
}

/** 找当前等级定义（默认 Rookie）*/
function findLevelDef(level: WorkflowLevel): WorkflowLevelDef {
  return WORKFLOW_LEVELS.find(l => l.level === level) ?? WORKFLOW_LEVELS[0]!;
}

export const workflowCommand: CommandDef = {
  name: 'workflow',
  description: '切换工作流等级（/workflow 或 /workflow 1|2|3|Rookie|Pro|Veteran）',
  aliases: ['wf'],
  handler: async (ctx: CommandContext) => {
    const store = ctx.store;
    if (!store) return;

    const arg = ctx.args[0];

    // /workflow status → 显示当前等级
    if (arg === 'status' || arg === '?') {
      const current = (store.state as any).workflowLevel as WorkflowLevel ?? 1;
      const def = findLevelDef(current);
      store.addSystemCard(
        `当前工作流等级：${def.name} (Level ${def.level})\n` +
        `策略：${def.strategy}\n` +
        `花费：${def.cost}\n\n` +
        `${def.when}`
      );
      return;
    }

    // /workflow 1|2|3|Rookie|Pro|Veteran → 直接切换
    if (arg) {
      const level = resolveLevel(arg);
      if (level === null) {
        store.addSystemCard(
          `无效的等级参数：${arg}\n` +
          `用法：/workflow [1|2|3|Rookie|Pro|Veteran|status]\n` +
          `或直接输入 /workflow 进入选择器`
        );
        return;
      }
      const def = findLevelDef(level);
      store.dispatch({ type: 'setMeta', patch: { workflowLevel: level } as any });
      store.addSystemCard(
        `工作流等级切换为 ${def.name} (Level ${def.level})\n` +
        `${def.when}\n\n` +
        `花费：${def.cost}`
      );
      return;
    }

    // /workflow → 弹出选择器（带光波动画）
    const currentLevel = (store.state as any).workflowLevel as WorkflowLevel ?? 1;
    store.dispatch({
      type: 'setMeta',
      patch: {
        workflowPicker: { levels: WORKFLOW_LEVELS, current: currentLevel },
      } as any,
    });
  },
};
