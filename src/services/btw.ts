// ════════════════════════════════════════════════════════════
// services/btw.ts — BTW 子 agent 查资料功能
// ════════════════════════════════════════════════════════════
// 场景：主 agent 回答时遇到不确定的事实/文档/API
// 流程：
//   1. 主 agent 调用 btw_lookup 工具，传入查询问题
//   2. btw 服务派一个子 agent（独立上下文）去查
//   3. 子 agent 用 search/web_search/read_file 查资料
//   4. 结果流式显示在 BtwCard 里（不污染主上下文）
//   5. 查完后自动收起，结果摘要注入主 agent
//
// 默认打开，主 agent 自动判断何时调用
// ════════════════════════════════════════════════════════════
import { createClient } from '../core/api-client.ts';
import { runMainAgent } from '../core/agent/main.ts';
import type { AgentState } from './agentService.ts';

export interface BtwCallbacks {
  /** 流式输出子 agent 的回答 */
  onStream?: (text: string) => void;
  /** 查询完成 */
  onDone?: (summary: string) => void;
  /** 出错 */
  onError?: (err: string) => void;
  /** 中断信号 */
  signal?: AbortSignal;
}

/**
 * 执行一次 BTW 查询
 * 派一个独立子 agent，用极简系统提示，只查资料不写代码
 */
export async function runBtwLookup(
  query: string,
  parentState: AgentState,
  callbacks: BtwCallbacks,
): Promise<string> {
  const api = await createClient();

  // 子 agent 的系统提示：极简，只查资料
  const systemPrompt = `你是 ForgeMeteor 的 BTW 查询子 agent。

你的任务是：快速查资料，回答主 agent 的问题。

## 规则
- 你只能读文件、搜索，不能写入任何文件
- 回答要简洁、准确、直接
- 不要废话，不要重复问题
- 如果查不到，直接说"查不到"
- 用中文回答
- 回答控制在 200 字以内

## 查询问题
${query}`;

  try {
    // 用一个临时的 state，只带必要上下文
    const subState: AgentState = {
      messages: [],
      plan: null,
      memoryDoc: parentState.memoryDoc,
    };

    const result = await runMainAgent(
      api,
      query,
      subState,
      {
        onStream: (t: string) => callbacks.onStream?.(t),
        onPermission: async () => true, // 子 agent 只读，自动允许
        signal: callbacks.signal,
      },
    );

    // 提取最后一条 assistant 消息作为答案
    const lastAssistant = [...result.messages].reverse().find((m: any) => m.role === 'assistant');
    const answer = lastAssistant?.content ?? '';
    callbacks.onDone?.(answer);
    return answer;
  } catch (err: any) {
    const msg = err?.message || String(err);
    callbacks.onError?.(msg);
    return '';
  }
}

/**
 * 构建 BTW 的系统提示词（注入主 agent）
 * 让主 agent 在遇到不确定的事实时，自动调用 btw_lookup
 */
export function buildBtwSystemPrompt(): string {
  return `## BTW 自动查资料（默认开启）

当你在回答用户问题时，如果遇到以下情况，**必须**调用 \`btw_lookup\` 工具查资料，不要凭记忆瞎编：

### 触发条件
1. **不确定的 API/库用法**：比如"React 19 的 use() 钩子怎么用"
2. **不确定的版本特性**：比如"TypeScript 5.5 新增了什么"
3. **不确定的事实**：比如"某个函数的默认行为是什么"
4. **需要查文档**：比如"这个库的配置选项有哪些"
5. **需要看代码**：比如"这个项目的某个函数实现"

### 不触发条件
- 你确定的事实（基础语法、常见模式）
- 用户明确说"你直接说"或"不用查"
- 纯逻辑推理题

### 调用方式
\`\`\`
btw_lookup({ query: "具体问题" })
\`\`\`

### 规则
- 查询结果会显示在 BtwCard 里，不占用你的上下文
- 查完后结果摘要会注入你的上下文，你可以基于它回答
- 一次只查一个问题，不要批量查
- 查资料时继续回答其他部分，不要干等`;
}
