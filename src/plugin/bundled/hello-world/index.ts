// ════════════════════════════════════════════════════════════
// bundled/hello-world/index.ts — Hello World 示例插件
// ════════════════════════════════════════════════════════════
// 演示插件系统的三大能力：
//   1. 注册 slash 命令：/hello
//   2. 注册工具：hello_greet（让 AI 能调用）
//   3. 注入 TUI footer slot：在底部显示 "Hello from Hello World plugin"
//   4. 注入系统提示：让 AI 知道有 hello_greet 工具
//
// 用法：
//   1. 此文件位于 src/plugin/bundled/hello-world/（内置插件，自动加载）
//   2. 重新启动 fm，输入 /hello 看效果
//   3. 问 AI "用 hello_greet 工具跟我打招呼"，AI 会调用它
//
// 这是用户开发第三方插件的模板。
// ════════════════════════════════════════════════════════════
import type { Plugin } from '../../types.ts';
import { tool } from '../../types.ts';
import { z } from 'zod';
import React from 'react';
import { Box, Text } from 'ink';

/** hello_greet 工具定义（类型由 tool() 推断，避免 zod enum 显式注解不匹配）*/
const helloGreetTool = tool({
  description: '用指定语言打招呼。当用户说"跟我打招呼"或"hello"时调用。',
  args: {
    name: z.string().describe('要打招呼的对象名字'),
    lang: z.enum(['zh', 'en']).optional().describe('语言：zh 中文（默认）/ en 英文'),
  },
  requiresPermission: false,
  async execute(args, ctx) {
    const lang = args.lang ?? 'zh';
    const greeting = lang === 'zh' ? `你好，${args.name}！` : `Hello, ${args.name}!`;
    ctx.metadata?.({ title: `打招呼 (${lang})` });
    return {
      title: `打招呼 (${lang})`,
      output: greeting,
      metadata: { lang, name: args.name },
    };
  },
});

/** Footer 插槽渲染：在 TUI 底部显示品牌 */
function FooterBrand(): React.ReactElement {
  return React.createElement(
    Box,
    { justifyContent: 'center' },
    React.createElement(Text, { dimColor: true, color: 'magenta' },
      '✨ Powered by Hello World Plugin',
    ),
  );
}

/** 插件工厂 */
const helloWorldPlugin: Plugin = async (ctx, options) => {
  ctx.log('Hello World 插件加载');

  // 1. 注册 slash 命令（用 handler(ctx) 签名与 CommandDef 一致）
  ctx.registerCommand({
    name: 'hello',
    description: 'Hello World 插件的演示命令',
    aliases: ['hi', 'hey'],
    category: 'demo',
    async handler(execCtx) {
      const name = (execCtx.args[0] ?? '').trim() || '世界';
      execCtx.store?.addSystemCard(`👋 Hello, ${name}!（来自 hello-world 插件）`, 'info');
    },
  });

  // 2. 注册工具
  ctx.registerTool('hello_greet', helloGreetTool);

  // 3. 注入系统提示
  ctx.injectSystemPrompt(
    '【hello-world 插件】你可以使用 hello_greet 工具跟用户打招呼，参数：name（必填）, lang（zh/en，可选）。',
  );

  // 4. 注册 TUI 插槽（footer，覆盖原 FooterBar）
  ctx.registerSlot('footer', FooterBrand, { mode: 'replace', priority: 0 });

  // 5. 订阅事件
  ctx.onEvent((event) => {
    if (event.type === 'message.before') {
      ctx.log(`收到用户消息: ${event.message.slice(0, 50)}`);
    }
  });

  // 6. KV 演示：记录调用次数
  const count = ctx.kv.get<number>('calls', 0);
  ctx.kv.set('calls', count + 1);
  ctx.log(`这是 Hello World 插件第 ${count + 1} 次加载`);

  return {
    dispose: async () => {
      ctx.log('Hello World 插件卸载');
    },
  };
};

export default helloWorldPlugin;
export const server = helloWorldPlugin;
