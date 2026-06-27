// ════════════════════════════════════════════════════════════
// core/agent/dudeSession.ts — /dude 并行子 agent 调度器
// ════════════════════════════════════════════════════════════
// 设计：
//   - 一个 DudeSession 管理多个 Buddy（子 agent）
//   - dispatch(idea) → AI 决定：派给新 buddy 还是已有 buddy
//   - buddy 后台并行工作，完成后通过 store 更新卡片
//   - 用户可以一直发消息，不等 buddy 完成
//
// 适用场景：
//   - 写报告：每个 buddy 负责一章
//   - 做 PPT：每个 buddy 负责一页
//   - 头脑风暴：buddy 们各自探索不同方向
// ════════════════════════════════════════════════════════════
import { createClient } from '../api-client.js';

interface Buddy {
  id: string;
  name: string;        // 子伙伴代号（如 "B1"、"页面1写手"）
  task: string;        // 当前任务描述
  status: 'working' | 'done' | 'error' | 'idle';
  history: string[];   // 任务历史（用户调整过几次）
  result?: string;     // 最终产出
}

interface DudeState {
  active: boolean;
  buddies: Buddy[];
  cardId?: string;     // TUI 卡片 ID
}

const state: DudeState = {
  active: false,
  buddies: [],
};

const DISPATCHER_PROMPT = `你是一个任务调度员（Dude）。用户会给你一段想法，你要决定怎么分配给子伙伴。

规则：
1. 分析用户想法，拆成 1-4 个独立子任务
2. 每个子任务分配给一个 Buddy
3. 如果用户的想法是对已有任务的调整，指明调整哪个 Buddy
4. 输出 JSON 格式：
\`\`\`json
{
  "actions": [
    { "type": "create", "name": "Buddy代号", "task": "具体任务描述" },
    { "type": "update", "name": "已有Buddy代号", "task": "调整后的任务描述" }
  ]
}
\`\`\`

例子1（新建）：
用户："帮我写一份产品报告，分5部分"
输出：{"actions":[{"type":"create","name":"报告-引言","task":"写产品报告的引言部分"},...共5个]}

例子2（调整）：
用户："第二部分要加图表"
输出：{"actions":[{"type":"update","name":"报告-第二部分","task":"在原有基础上加入图表说明"}]}

注意：子任务要明确独立，便于并行。名字要能看出负责什么。`;

const BUDDY_PROMPT = `你是一个子伙伴（Buddy），负责完成调度员分配给你的任务。

规则：
1. 专注完成你的任务，不要管其他子伙伴
2. 产出要完整可用（如果是文档就写完整章节，不要写"此处省略"）
3. 用中文
4. 如果任务描述有调整，基于之前的结果修改，不要从头重写`;

/** 派发用户的想法给子伙伴们 */
export async function dispatch(idea: string, store?: any): Promise<void> {
  state.active = true;

  // 1. 让调度员 AI 决定怎么分配
  const api = await createClient();
  const dispatchResult = await api.chat({
    model: '',
    system: DISPATCHER_PROMPT,
    messages: [
      {
        role: 'user',
        content: `当前子伙伴：\n${state.buddies.map(b => `- ${b.name}: ${b.task} (${b.status})`).join('\n') || '（无）'}\n\n用户想法：${idea}`,
      },
    ],
    max_tokens: 600,
  });

  // 2. 解析分配结果
  let actions: Array<{ type: string; name: string; task: string }> = [];
  try {
    const jsonMatch = dispatchResult.text?.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      actions = parsed.actions || [];
    }
  } catch {
    // JSON 解析失败 → 退化成单个新 buddy
    actions = [{ type: 'create', name: `Buddy-${state.buddies.length + 1}`, task: idea }];
  }

  // 3. 执行分配
  for (const action of actions) {
    if (action.type === 'create') {
      const buddy: Buddy = {
        id: `buddy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: action.name,
        task: action.task,
        status: 'working',
        history: [action.task],
      };
      state.buddies.push(buddy);
      // 异步执行（不 await，让多个 buddy 并行）
      runBuddy(buddy, store);
    } else if (action.type === 'update') {
      const buddy = state.buddies.find(b => b.name === action.name);
      if (buddy) {
        buddy.task = action.task;
        buddy.history.push(action.task);
        buddy.status = 'working';
        // 重新执行（基于之前的 result）
        runBuddy(buddy, store);
      }
    }
  }

  // 4. 更新 TUI 卡片
  updateCard(store);
}

/** 单个 buddy 执行任务（异步，不阻塞） */
async function runBuddy(buddy: Buddy, store?: any): Promise<void> {
  try {
    const api = await createClient();
    const contextMsg = buddy.result
      ? `之前的产出：\n${buddy.result}\n\n调整要求：${buddy.task}`
      : `任务：${buddy.task}`;

    const result = await api.chat({
      model: '',
      system: BUDDY_PROMPT,
      messages: [{ role: 'user', content: contextMsg }],
      max_tokens: 2000,
    });

    buddy.result = result.text || '(空)';
    buddy.status = 'done';
  } catch (err: any) {
    buddy.result = `失败：${err?.message ?? err}`;
    buddy.status = 'error';
  }
  updateCard(store);
}

/** 更新 TUI 中的 dude 卡片 */
function updateCard(store?: any): void {
  if (!store) return;
  if (!state.cardId) {
    state.cardId = `dude-${Date.now()}`;
    store.addCard({
      id: state.cardId,
      kind: 'dude',
      buddies: state.buddies.map(b => ({ name: b.name, task: b.task, status: b.status, result: b.result })),
      status: 'active',
      createdAt: Date.now(),
    } as any);
  } else {
    store.updateCard(state.cardId, {
      buddies: state.buddies.map(b => ({ name: b.name, task: b.task, status: b.status, result: b.result })),
    } as any);
  }
}

export const DudeSession = {
  dispatch,
  getStatus(): DudeState {
    return { ...state, buddies: state.buddies.map(b => ({ ...b })) };
  },
  end() {
    state.active = false;
    state.buddies = [];
    state.cardId = undefined;
  },
};
