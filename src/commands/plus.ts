// ════════════════════════════════════════════════════════════
// /plus — 开启 Plus 模式（workflow + 最大深度思考）
// 适合：大型代码库排查 bug、几百个文件迁移、安全审计、
//       重构前多角度评估、深度研究多路搜索交叉验证
// 激活后输入框发一圈蓝光持续 2s，系统提示词切换到 workflow 模式
// 再次输入 /plus 关闭
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';

export const plusCommand: CommandDef = {
  name: 'plus',
  description: '开启 Plus 模式（workflow + 最大深度思考，消耗更多 token）',
  handler: async (ctx: CommandContext) => {
    const store = ctx.store;
    if (!store) return;

    const currentState = store.state;
    const newMode = !currentState.plusMode;

    store.dispatch({
      type: 'setMeta',
      patch: {
        plusMode: newMode,
        // 开启时触发蓝色高光穿越字体动画（3 次循环，共 4.5s）
        plusGlowUntil: newMode ? Date.now() + 4500 : 0,
      },
    });

    if (newMode) {
      store.addSystemCard(
        'Plus 模式已开启\n\n' +
        '适合场景：\n' +
        '1. 大型代码库排查 bug\n' +
        '2. 几百个文件的迁移\n' +
        '3. 安全审计（鉴权、输入校验、危险写法）\n' +
        '4. 重构前多角度评估方案\n' +
        '5. 深度研究，多路搜索交叉验证\n\n' +
        '注意：消耗更多 token，适合大任务。再次输入 /plus 关闭。'
      );
    } else {
      store.addSystemCard('Plus 模式已关闭');
    }
  },
};
