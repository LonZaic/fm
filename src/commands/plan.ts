// ════════════════════════════════════════════════════════════
// /plan — 查看当前计划（通过 store 添加 PlanCard）
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import type { PlanStep } from '../tui/state/cards.js';

export const planCommand: CommandDef = {
  name: 'plan',
  description: '查看当前执行计划',
  handler: (ctx) => {
    const plan = ctx.state.plan as any;
    if (!plan) {
      ctx.store?.addSystemCard('当前没有计划');
      return;
    }
    const steps: PlanStep[] = (plan.steps || []).map((s: any) => ({
      id: s.id ?? String(Math.random()),
      title: s.title ?? s.description ?? '',
      status: s.status ?? 'pending',
      detail: s.detail,
    }));
    ctx.store?.addPlanCard(plan.title || '执行中', steps);
  },
};
