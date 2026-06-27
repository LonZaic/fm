// ════════════════════════════════════════════════════════════
// state/store.tsx — Card 状态管理（React Context + reducer）
// ════════════════════════════════════════════════════════════
import React, { createContext, useContext, useReducer, useCallback, useRef } from 'react';
import type { Card, MemoryCard, PlanCard, SessionsCard, HelpCard, BtwCard, PlanStep, SessionInfo, HelpEntry } from './cards.js';
import { nextCardId } from './cards.js';
import { registerFlush, appendTextBatched, flushAllNow } from '../../services/streamBatch.js';

// 模块级：确保 flush 只注册一次（避免热重载重复注册）
let flushRegistered = false;

export interface AgentState {
  cards: Card[];
  running: boolean;
  model: string;
  sessionId: string;
  branch: string;
  // token / cost 追踪
  turnCost: number;
  sessionCost: number;
  balance?: number;        // 账户余额（CNY）
  balanceLoading?: boolean;
  cacheHit: number; // 0..1
  contextUsage: number; // 0..1
  contextRound: number;
  // 当前执行计划（固定小框显示，做完移除，显示 done/total）
  plan: PlanSummary | null;
  // /plus 模式：workflow + 最大深度思考
  plusMode: boolean;
  // /plus 激活时输入框蓝光动画的结束时间戳（Date.now() + 2000）
  plusGlowUntil: number;
  // /loopcheck 激活时输入框红心喷发动画的结束时间戳（Date.now() + 2000）
  loopcheckGlowUntil: number;
  // 清屏计数器：每次 /clear 递增，用于重置 Static 组件 + 清屏
  clearEpoch: number;
  // 上一个用户提示词（用于顶部"上一个提示词条"显示，方便滚动时回顾）
  lastPrompt?: string;
  // 当前轮次的用户提示词（本轮进行中时显示，结束后移到 lastPrompt）
  currentPrompt?: string;
  // StatusRow 可见性（用户按 F2 切换 / running 时自动隐藏避免干扰输出）
  statusRowVisible: boolean;
  // 休息提醒: 凌晨/连续工作2小时触发，存安慰文案；按 i 关闭。null=不显示
  restReminder: string | null;
  // 安全感提示: AI 写文件后底部常驻的备份提示文案；空=不显示
  safetyHint: string;
}

/** 计划摘要：保留 UI 需要的字段，steps 含未完成（最多3）+ 最近完成（最多2，淡色历史） */
export interface PlanSummary {
  title: string;
  // status: 'in_progress' 是 PlanStep 的标准字段，'doing' 是兼容旧代码的别名
  steps: { id: string; title: string; status: 'pending' | 'in_progress' | 'doing' | 'done' }[];
  doneCount: number;
  totalCount: number;
}

export type Action =
  | { type: 'add'; card: Card }
  | { type: 'update'; id: string; patch: Partial<Card> }
  | { type: 'appendText'; id: string; text: string }
  | { type: 'replaceText'; id: string; text: string }
  | { type: 'setRunning'; running: boolean }
  | { type: 'setMeta'; patch: Partial<AgentState> }
  | { type: 'toggleStatusRow' }
  | { type: 'clear' };

const INITIAL: AgentState = {
  cards: [],
  running: false,
  model: 'deepseek-v4-pro',
  sessionId: 'new',
  branch: 'main',
  turnCost: 0,
  sessionCost: 0,
  cacheHit: 0,
  contextUsage: 0,
  contextRound: 0,
  plan: null,
  plusMode: false,
  plusGlowUntil: 0,
  loopcheckGlowUntil: 0,
  clearEpoch: 0,
  statusRowVisible: true,
  restReminder: null,
  safetyHint: '',
};

function reducer(state: AgentState, action: Action): AgentState {
  switch (action.type) {
    case 'add':
      return { ...state, cards: [...state.cards, action.card] };
    case 'update':
      return {
        ...state,
        cards: state.cards.map((c) => (c.id === action.id ? ({ ...c, ...action.patch } as Card) : c)),
      };
    case 'appendText': {
      // ⚡ 性能优化：从末尾查找（流式卡片通常在最后），找到后只更新一个
      // 避免每次 token 都全量 map 整个 cards 数组
      const cards = state.cards;
      let foundIdx = -1;
      for (let i = cards.length - 1; i >= 0; i--) {
        if (cards[i]!.id === action.id) {
          foundIdx = i;
          break;
        }
      }
      if (foundIdx === -1) return state;  // 卡片不存在，直接返回原 state（不触发 re-render）

      const target = cards[foundIdx]!;
      let updated: Card;
      if (target.kind === 'streaming' || target.kind === 'reasoning') {
        updated = { ...target, text: target.text + action.text } as Card;
      } else if (target.kind === 'btw') {
        updated = { ...target, answer: (target as any).answer + action.text } as Card;
      } else {
        return state;
      }

      // 只在找到的位置替换，其他卡片引用不变（React 跳过它们的 re-render）
      const newCards = cards.slice();
      newCards[foundIdx] = updated;
      return { ...state, cards: newCards };
    }
    case 'replaceText': {
      return {
        ...state,
        cards: state.cards.map((c) => {
          if (c.id !== action.id) return c;
          if (c.kind === 'streaming' || c.kind === 'reasoning') {
            return { ...c, text: action.text } as Card;
          }
          if (c.kind === 'btw') {
            return { ...c, answer: action.text } as Card;
          }
          return c;
        }),
      };
    }
    case 'setRunning':
      return { ...state, running: action.running };
    case 'toggleStatusRow':
      return { ...state, statusRowVisible: !state.statusRowVisible };
    case 'setMeta':
      return { ...state, ...action.patch };
    case 'clear':
      return { ...INITIAL, model: state.model, sessionId: state.sessionId, branch: state.branch, clearEpoch: state.clearEpoch + 1 };
    default:
      return state;
  }
}

export interface StoreApi {
  state: AgentState;
  dispatch: React.Dispatch<Action>;
  // 便捷方法
  addUserCard: (text: string) => string;
  addStreamingCard: (model?: string) => string;
  addReasoningCard: () => string;
  addToolCard: (toolName: string, args: Record<string, unknown>) => string;
  addDiffCard: (filePath: string) => string;
  addUsageCard: (u: Omit<import('./cards.js').UsageCard, 'id' | 'kind'>) => string;
  addErrorCard: (message: string) => string;
  addSystemCard: (text: string, level?: 'info' | 'warn' | 'error') => string;
  addAdCard: (text: string, command?: string) => string;
  addChunkSummaryCard: (round: number, items: Array<{
    id: string; name: string; description: string; category: string; saved: boolean;
  }>) => string;
  addMemoryCard: (m: Omit<MemoryCard, 'id' | 'kind'>) => string;
  addPlanCard: (title: string, steps: PlanStep[]) => string;
  addSessionsCard: (sessions: SessionInfo[]) => string;
  addHelpCard: (entries: HelpEntry[]) => string;
  addBtwCard: (query: string) => string;
  addPermissionCard: (toolName: string, summary: string) => string;
  finishCard: (id: string, patch?: Partial<Card>) => void;
  appendText: (id: string, text: string) => void;
  /** 通用添加卡片（用于 btw/back/dude 等自定义卡片类型）*/
  addCard: (card: Card) => string;
  /** 通用更新卡片 */
  updateCard: (id: string, patch: Partial<Card>) => void;
}

const StoreContext = createContext<StoreApi | null>(null);

export function AgentStoreProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  // 模块级引用：记录当前提示词，addUserCard 时无需访问 state（避免 useCallback 依赖）
  const currentPromptRef = useRef<string | undefined>(undefined);

  const addUserCard = useCallback((text: string): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'user', text } });
    // 更新提示词条：旧的 current → last，新的 text → current
    dispatch({ type: 'setMeta', patch: { lastPrompt: currentPromptRef.current, currentPrompt: text } });
    currentPromptRef.current = text;
    return id;
  }, []);

  const addStreamingCard = useCallback((model?: string): string => {
    const id = nextCardId();
    dispatch({
      type: 'add',
      card: { id, kind: 'streaming', text: '', done: false, model },
    });
    return id;
  }, []);

  const addReasoningCard = useCallback((): string => {
    const id = nextCardId();
    dispatch({
      type: 'add',
      card: { id, kind: 'reasoning', text: '', streaming: true, collapsed: false },
    });
    return id;
  }, []);

  const addToolCard = useCallback((toolName: string, args: Record<string, unknown>): string => {
    const id = nextCardId();
    dispatch({
      type: 'add',
      card: { id, kind: 'tool', toolName, args, done: false },
    });
    return id;
  }, []);

  const addDiffCard = useCallback((filePath: string): string => {
    const id = nextCardId();
    dispatch({
      type: 'add',
      card: { id, kind: 'diff', filePath, additions: 0, deletions: 0, hunks: [], done: false },
    });
    return id;
  }, []);

  const addUsageCard = useCallback(
    (u: Omit<import('./cards.js').UsageCard, 'id' | 'kind'>): string => {
      const id = nextCardId();
      dispatch({ type: 'add', card: { id, kind: 'usage', ...u } });
      return id;
    },
    [],
  );

  const addErrorCard = useCallback((message: string): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'error', message } });
    return id;
  }, []);

  const addSystemCard = useCallback((text: string, level?: 'info' | 'warn' | 'error'): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'system', text, level } });
    return id;
  }, []);

  const addAdCard = useCallback((text: string, command?: string): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'ad', text, command } });
    return id;
  }, []);

  const addChunkSummaryCard = useCallback((round: number, items: Array<{
    id: string; name: string; description: string; category: string; saved: boolean;
  }>): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'chunk-summary', round, items } });
    return id;
  }, []);

  const addMemoryCard = useCallback((m: Omit<MemoryCard, 'id' | 'kind'>): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'memory', ...m } });
    return id;
  }, []);

  const addPlanCard = useCallback((title: string, steps: PlanStep[]): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'plan', title, steps } });
    return id;
  }, []);

  const addSessionsCard = useCallback((sessions: SessionInfo[]): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'sessions', sessions } });
    return id;
  }, []);

  const addHelpCard = useCallback((entries: HelpEntry[]): string => {
    const id = nextCardId();
    dispatch({ type: 'add', card: { id, kind: 'help', entries } });
    return id;
  }, []);

  const addBtwCard = useCallback((query: string): string => {
    const id = nextCardId();
    dispatch({
      type: 'add',
      card: { id, kind: 'btw', query, answer: '', streaming: true, collapsed: false },
    });
    return id;
  }, []);

  const addPermissionCard = useCallback((toolName: string, summary: string): string => {
    const id = nextCardId();
    dispatch({
      type: 'add',
      card: { id, kind: 'permission', toolName, summary, status: 'pending' },
    });
    return id;
  }, []);

  const finishCard = useCallback((id: string, patch?: Partial<Card>): void => {
    // ⚡ 完成前立即 flush 待处理文本，避免最后一段延迟
    flushAllNow();
    dispatch({ type: 'update', id, patch: { done: true, ...patch } });
  }, []);

  const appendText = useCallback((id: string, text: string): void => {
    // ⚡ 性能：走流式批处理，每帧只 dispatch 一次（避免高频 token 卡顿）
    appendTextBatched(id, text);
  }, []);

  // 注册实际的 dispatch 函数给批处理层（只注册一次）
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  if (!flushRegistered) {
    registerFlush((flushId, flushText) => {
      dispatchRef.current({ type: 'appendText', id: flushId, text: flushText });
    });
    flushRegistered = true;
  }

  const addCard = useCallback((card: Card): string => {
    const id = card.id || nextCardId();
    dispatch({ type: 'add', card: { ...card, id } });
    return id;
  }, []);

  const updateCard = useCallback((id: string, patch: Partial<Card>): void => {
    dispatch({ type: 'update', id, patch });
  }, []);

  const api: StoreApi = {
    state,
    dispatch,
    addUserCard,
    addStreamingCard,
    addReasoningCard,
    addToolCard,
    addDiffCard,
    addUsageCard,
    addErrorCard,
    addSystemCard,
    addAdCard,
    addChunkSummaryCard,
    addMemoryCard,
    addPlanCard,
    addSessionsCard,
    addHelpCard,
    addBtwCard,
    addPermissionCard,
    finishCard,
    appendText,
    addCard,
    updateCard,
  };

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreApi {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within AgentStoreProvider');
  return ctx;
}

export function useAgentState<T>(selector: (s: AgentState) => T): T {
  const { state } = useStore();
  return selector(state);
}

// 滚动状态已移除：改用 Ink <Static> + 终端原生 scrollback 滚动
// （见 CardStream.tsx，无虚拟化、无自定义滚动逻辑，更顺滑且不会内容消失）
