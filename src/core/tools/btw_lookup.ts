// ============================================================
// btw_lookup 工具 — BTW 查资料（主 agent 自动调用）
//
// 这个工具本身不执行真正的查询，真正的查询逻辑在
// fm-cli 的 App.tsx 里通过 onToolStart 拦截处理。
//
// 这里只是为了让 AI 知道有这个工具可用，并能调用它。
// 工具的 handler 返回一个占位结果，真正的结果由
// 上层（fm-cli）异步注入。
// ============================================================
import type { ToolDef } from '../types.js'

export const btwLookupTool: ToolDef = {
  name: 'btw_lookup',
  description: `BTW 查资料：当你遇到不确定的事实、API 用法、版本特性、文档内容时，调用此工具派子 agent 去查。

触发场景：
- 不确定的 API/库用法（如"React 19 的 use() 怎么用"）
- 不确定的版本特性（如"TypeScript 5.5 新增了什么"）
- 需要查文档（如"这个库的配置选项有哪些"）
- 需要看代码（如"这个项目的某个函数实现"）

不触发场景：
- 你确定的事实（基础语法、常见模式）
- 用户明确说"你直接说"或"不用查"

调用后：
- 子 agent 会独立查资料，结果流式显示在 BtwCard
- 查完后结果摘要会注入你的上下文
- 你可以基于查到的结果继续回答用户

参数：
- query: 具体问题（一句话，明确）`,
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: '要查询的具体问题，一句话，明确具体',
      },
    },
    required: ['query'],
  },
  handler: async (args: any) => {
    // 真正的查询由上层（fm-cli App.tsx）拦截处理
    // 这里只返回占位结果，避免工具调用报错
    const query = args?.query ?? ''
    return `BTW 查询已派发: ${query}\n结果将通过 BtwCard 流式显示，完成后注入上下文。`
  },
  requiresPermission: false,
}
