// ════════════════════════════════════════════════════════════
// /prefrontend — 前端风格选择预览
// 触发交互式 overlay：问题选择 → AI 生成 HTML 预览 → 浏览器打开 → 确认/补充
// 用户确认后注入 prefrontend 系统提示，主 Agent 按此风格生成前端
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { buildPrefrontendSystemPrompt } from '../services/prefrontend.ts';

export const prefrontendCommand: CommandDef = {
  name: 'prefrontend',
  description: '前端风格选择预览，AI 问你风格 → 生成 HTML 预览 → 确认后按此风格开发',
  aliases: ['style', 'ui-style'],
  handler: async (ctx: CommandContext) => {
    // 触发 PrefrontendPicker overlay
    ctx.store?.dispatch({ type: 'setMeta', patch: { prefrontendPicker: true } as any });

    // 监听 overlay 完成事件，注入系统提示
    const onDone = (result: any) => {
      if (result) {
        const prompt = buildPrefrontendSystemPrompt();
        ctx.injectSystemPrompt?.(prompt);
      }
      process.removeListener('fm:prefrontend-done' as any, onDone);
    };
    process.on('fm:prefrontend-done' as any, onDone);
  },
};
