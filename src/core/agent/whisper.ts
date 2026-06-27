// ════════════════════════════════════════════════════════════
// core/agent/whisper.ts — Whisper 实时输入监测
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "在 agent 做事的过程中，输入框依旧可以自由打字，
//    后台会有个 ai 实时监测你的输入框内容，即使你没发出去，
//    它识别到了就会给你个选项，是否要我现在并入正在做事的agent？
//    竖向排列是和否，上下键选，enter确认，
//    选了是，输入框里的提示词就会被并入正在做事的ai"
//
// 实现：
//   - WhisperMonitor 监听输入框内容变化（通过回调）
//   - 防抖 1.5 秒后，判断输入是否"有意义的补充指令"
//   - 如果是 → 弹出"是否并入主 agent？"的选项卡
//   - 用户选"是" → 把输入内容注入主 agent 的下一轮对话
//   - 用户选"否" → 关闭提示，继续打字
//
// ⚠️ 双保险：仅 Agent 运行时才触发，用户暂停/退出立即停止
// ════════════════════════════════════════════════════════════
import { createClient } from '../api-client.js';
import { isAgentActive } from '../../services/agentActivity.js';

/** Whisper 状态 */
interface WhisperState {
  active: boolean;          // 是否在监测
  lastChecked: string;      // 上次检查的内容（避免重复检查）
  pendingProposal: string | null;  // 待确认的提议
  debounceTimer: NodeJS.Timeout | null;
}

const state: WhisperState = {
  active: false,
  lastChecked: '',
  pendingProposal: null,
  debounceTimer: null,
};

const listeners = new Set<(proposal: string | null) => void>();

function notify(proposal: string | null) {
  state.pendingProposal = proposal;
  for (const l of listeners) l(proposal);
}

/** 判断输入是否是"有意义的补充指令"（而非半截拼音）*/
async function isMeaningfulInput(input: string): Promise<boolean> {
  // 简单规则：长度 > 5 且以中文/英文结尾（不是拼音字母中间态）
  if (input.length < 5) return false;
  // 包含空格或标点 → 可能是完整想法
  if (/[\s，。？！,.?!]/.test(input)) return true;
  // 纯中文 ≥ 5 字 → 完整
  if (/^[\u4e00-\u9fa5]{5,}$/.test(input)) return true;
  // 纯英文 ≥ 8 字符 → 可能是完整想法
  if (/^[a-zA-Z\s]{8,}$/.test(input)) return true;
  return false;
}

/** 让 AI 判断输入是否值得并入主 agent */
async function shouldProposeMerge(input: string): Promise<boolean> {
  try {
    const api = await createClient();
    const result = await api.chat({
      model: '',
      system: '你判断用户输入是否是对正在进行的任务的补充指令。只回答"是"或"否"。',
      messages: [
        {
          role: 'user',
          content: `用户输入："${input}"\n这看起来像是对当前任务的补充指令或调整吗？（是/否）`,
        },
      ],
      max_tokens: 5,
    });
    return result.text?.trim().startsWith('是') ?? false;
  } catch {
    return false;
  }
}

/** 输入框内容变化时调用 */
export function onInputChange(text: string): void {
  // ⚠️ 双保险：Agent 不在运行 → 直接返回（不烧 token）
  if (!isAgentActive()) {
    notify(null);
    return;
  }
  if (!state.active) return;
  if (text === state.lastChecked) return;
  state.lastChecked = text;

  // 防抖 1.5 秒（用户停止打字后再判断）
  if (state.debounceTimer) clearTimeout(state.debounceTimer);
  state.debounceTimer = setTimeout(async () => {
    // ⚠️ 防抖结束后再次检查（用户可能在这 1.5 秒内按了暂停）
    if (!isAgentActive() || !state.active) {
      notify(null);
      return;
    }
    const trimmed = text.trim();
    if (trimmed.length < 5) {
      notify(null);
      return;
    }
    // 先本地快速判断
    const meaningful = await isMeaningfulInput(trimmed);
    if (!meaningful) {
      notify(null);
      return;
    }
    // ⚠️ 调 AI 前最后检查一次
    if (!isAgentActive()) {
      notify(null);
      return;
    }
    // 再让 AI 判断是否值得提议
    const shouldPropose = await shouldProposeMerge(trimmed);
    if (shouldPropose) {
      notify(trimmed);  // 弹出"是否并入？"提议
    } else {
      notify(null);
    }
  }, 1500);
}

/** 订阅提议变化 */
export function subscribeWhisper(listener: (proposal: string | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const WhisperMonitor = {
  /** 主 agent 开始工作时启动监测 */
  start() {
    state.active = true;
    state.lastChecked = '';
    state.pendingProposal = null;
  },
  /** 主 agent 停止工作时停止监测 */
  stop() {
    state.active = false;
    if (state.debounceTimer) {
      clearTimeout(state.debounceTimer);
      state.debounceTimer = null;
    }
    notify(null);
  },
  /** 用户确认并入 → 返回要注入的内容 */
  confirm(): string | null {
    const proposal = state.pendingProposal;
    notify(null);
    return proposal;
  },
  /** 用户拒绝 */
  reject() {
    notify(null);
  },
  /** 输入框内容变化时调用（触发监测）*/
  onInputChange(text: string): void {
    onInputChange(text);
  },
  /** 当前状态 */
  getState: () => ({ ...state }),
};
