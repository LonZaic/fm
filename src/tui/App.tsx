// ════════════════════════════════════════════════════════════
// App.tsx — 主应用组件（布局 + agent 回调桥接）
// ════════════════════════════════════════════════════════════
import { Box, Text, useStdout, useInput } from 'ink';
import React, { useCallback, useEffect, useRef } from 'react';
import { CardStream } from './layout/CardStream.js';
import { StatusRow } from './layout/StatusRow.js';
import { PromptBreadcrumb } from './layout/PromptBreadcrumb.js';
import { Composer } from './layout/Composer.js';
// PlanBox 固定边栏已删除 → 计划表改为 PlanCard 跟随对话流（像 Claude 的 todo list）
import { GlowOverlay } from './layout/GlowOverlay.js';
import { Overlay } from './layout/Overlay.js';
import { AskUserOverlay } from './layout/AskUserOverlay.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { AgentStoreProvider, useStore, useAgentState } from './state/store.js';
import { runAgent, type AgentState, type AgentCallbacks } from '../services/agentService.ts';
import { createInitialState } from '../services/agentService.ts';
import { createEmptyMemoryDoc } from '../core/types.ts';
import { handleMcpCall } from '../services/mcpService.ts';
import { handleRalphPromise, isRalphRunning } from '../commands/ralph.ts';
import { generateRoundSummary, extractRoundContext, incrementRound } from '../services/chunkSummary.ts';
import { getPendingSummary } from '../services/chunkStore.ts';
import { markActivity, startAdWatcher, stopAdWatcher, type AdItem } from '../services/adMode.ts';
import { markUserActivity } from '../services/userPrefs.ts';
import { setRuntimeModel } from '../core/config.ts';
import { shouldRemind, generateRestMessage, markReminded } from '../services/restReminder.ts';
import { RestReminderBar } from './layout/RestReminderBar.js';
import { FooterBar } from './layout/FooterBar.js';
// ── 插件系统：TUI 插槽注入 ──
import { FooterArea, initializePlugins, SlotRegistryProvider } from './plugin/SlotHost.tsx';
import { AppTopSlot, AppBottomSlot, BeforeCardsSlot, AfterCardsSlot, StatusBarRightSlot } from './plugin/slots.tsx';
import { PtyBridge } from './layout/PtyBridge.js';
import { ptyManager } from '../core/pty/index.js';
import { onWakeup, onMonitorLine, isAiSleeping, setAiSleeping, listCrons, cancelAllSleeps, listActiveMonitors } from '../services/sleepService.ts';
import { onModeChange, loadThreadMessages, saveThreadMessages, checkMainProtection, initMode } from '../services/modeService.ts';
import { matchChunkAndSkill } from '../core/agent/matcher.ts';
import { runBtwLookup, buildBtwSystemPrompt } from '../services/btw.ts';
import { fetchDeepSeekBalance, calcCostCny } from '../services/deepseek.ts';
import { recordTurnWithRalph, attachRalphCostTracker, detachRalphCostTracker, resetCost } from '../services/costTracker.ts';
import { generateSessionTitle, updateSessionTitle } from '../services/sessionTitle.ts';
import { saveCurrentSession } from '../services/sessionService.ts';
import { SessionManager } from '../hooks/useSession.ts';
import { abortController } from '../hooks/useAbort.ts';
import { findCommand } from '../commands/index.ts';
import { isAutoCompactEnabled } from '../commands/compact.ts';
import type { ToolCall as ToolCallT } from '../core/types.ts';
import { FG, GLYPH, TONE } from './theme/tokens.js';
import { isAlwaysAllowed, grantAlwaysAllow } from '../services/permissionStore.js';
import { DudeSession } from '../core/agent/dudeSession.ts';
import { useAwaySummary } from '../hooks/useAwaySummary.js';

export interface AppProps {
  model?: string;
  sessionId?: string;
  branch?: string;
  initialState?: AgentState;
  resumeData?: any;  // 恢复会话时的历史数据
}

// ═══ 重建卡片流（恢复会话时共用）═══
// 把历史 messages 按角色转成对应卡片，让用户看到完整对话历史
// - user（用户提示词）→ UserCard
// - assistant（AI 输出）→ StreamingCard（已 done）
// - tool/system → 跳过（结果已嵌入上下文，重建会过于复杂且噪声大）
// 跳过系统注入的内部提示（以 [系统]/[自动验证回路]/---/已暂停/已恢复 开头）
const INTERNAL_PROMPT_RE = /^\[系统\]|\[自动验证回路\]|^---$|^已暂停|^已恢复/;

function rebuildCardsFromMessages(store: ReturnType<typeof useStore>, messages: any[]): void {
  for (const m of messages) {
    if (m.role === 'user') {
      const text = typeof m.content === 'string' ? m.content : '';
      if (!text.trim()) continue;
      if (INTERNAL_PROMPT_RE.test(text.trim())) continue;
      store.addUserCard(text);
    } else if (m.role === 'assistant') {
      // 1. 推理卡片（如果有 reasoning）
      if (typeof m.reasoning === 'string' && m.reasoning.trim()) {
        const rid = store.addReasoningCard();
        store.appendText(rid, m.reasoning);
        store.finishCard(rid, { streaming: false, collapsed: true });
      }
      // 2. 文本回复卡片（即使空也建一张，保持时序）
      const text = typeof m.content === 'string' ? m.content : '';
      const sid = store.addStreamingCard(m.model);
      if (text) store.appendText(sid, text);
      store.finishCard(sid, { done: true });
      // 3. 工具调用 + 结果（按顺序还原，每条一张 ToolCard）
      const calls = Array.isArray(m.toolCalls) ? m.toolCalls : [];
      const results = Array.isArray(m.toolResults) ? m.toolResults : [];
      for (let i = 0; i < calls.length; i++) {
        const tc = calls[i];
        const tid = store.addToolCard(tc.name, tc.args || {});
        const tr = results[i];
        store.finishCard(tid, {
          done: true,
          result: tr?.content || tr?.output || '',
          isError: tr?.isError === true,
        });
      }
    }
    // system / tool 角色跳过（系统提示已是卡片形式，tool 结果已并入 assistant 的 toolCalls）
  }
}

export function App(props: AppProps): React.ReactElement {
  return (
    <AgentStoreProvider>
      <ErrorBoundary>
        <SlotRegistryProvider>
          <AppInner {...props} />
        </SlotRegistryProvider>
      </ErrorBoundary>
    </AgentStoreProvider>
  );
}

function AppInner({ model = 'deepseek-v4-pro', sessionId = 'new', branch = 'main', initialState, resumeData }: AppProps): React.ReactElement {
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;
  const rows = stdout?.rows ?? 24;

  const store = useStore();
  const agentStateRef = useRef<AgentState>(initialState ?? { messages: [], plan: null, memoryDoc: createEmptyMemoryDoc() });
  // 当前会话 ID（'new' 时首次发消息生成真实 ID，保证可被 /resume 找到）
  const currentSessionIdRef = useRef<string>(sessionId);
  const streamingCardId = useRef<string | null>(null);
  const reasoningCardId = useRef<string | null>(null);
  // PlanCard 在卡片流中的 ID（同一张卡片持续更新，像 todo list）
  const planCardId = useRef<string | null>(null);
  const toolCardIds = useRef<Map<string, string>>(new Map());
  const toolNameMap = useRef<Map<string, string>>(new Map());  // toolCallId → toolName
  const allowAllMode = useRef<boolean>(false);
  const pendingPermission = useRef<{ cardId: string; resolve: (ok: boolean) => void } | null>(null);
  const controllerMessageRef = useRef<boolean>(false);
  // 多模态输入：暂存用户从终端粘贴的图片，下一条文本消息会附带它
  const pendingImageRef = useRef<{ dataUrl: string; mimeType: string; byteSize: number; protocol: string } | null>(null);
  // 任务开始时间戳（用于声音/震动反馈判断"长任务"）
  const taskStartTimeRef = useRef<number>(0);
  // 本轮任务是否出错（finally 里 streamingCardId 已被清空，无法用于判断 ok）
  const taskHadErrorRef = useRef<boolean>(false);
  // 自适应压缩提示：避免同一轮重复提示
  const compactHintedRef = useRef<boolean>(false);
  // 会话管理器（命令通过 ctx.session 调用 save/list/load/delete）
  const sessionManagerRef = useRef<SessionManager | null>(null);
  if (sessionManagerRef.current === null) {
    sessionManagerRef.current = new SessionManager(
      agentStateRef.current.memoryDoc ?? createEmptyMemoryDoc(),
    );
  }
  // 任务模式（命令通过 ctx.setMode/getMode 读写）
  const modeRef = useRef<'auto' | 'plan' | 'explore' | 'simple'>('auto');

  /** 生成工具调用的简短描述 */
  const formatToolSummary = (tc: ToolCallT): string => {
    const args = tc.args || {};
    switch (tc.name) {
      case 'write_file':
      case 'edit_file':
      case 'create_file':
        return `写入 ${args.path || args.file || ''}`;
      case 'read_file':
        return `读取 ${args.path || args.file || ''}`;
      case 'run_command':
        return `执行 ${args.command || ''}`;
      case 'search':
        return `搜索 ${args.query || args.pattern || ''}`;
      default:
        return tc.name;
    }
  };

  /** 处理权限卡片决定 */
  const handlePermissionDecision = useCallback((cardId: string, decision: 'allow' | 'deny' | 'always') => {
    const pending = pendingPermission.current;
    if (!pending || pending.cardId !== cardId) return;

    if (decision === 'always') {
      // 找到对应工具名，持久化到 ~/.fm/permissions.json（跨会话生效）
      const card = store.state.cards.find((c) => c.id === cardId);
      if (card && card.kind === 'permission') {
        grantAlwaysAllow(card.toolName);
      }
    }

    store.finishCard(cardId, {
      status: decision === 'allow' ? 'allowed' : decision === 'always' ? 'always' : 'denied',
    });

    pending.resolve(decision !== 'deny');
    pendingPermission.current = null;
  }, [store]);

  // ── 失焦 5 分钟摘要（新 hook）──
  // 终端失焦 5 分钟后回来，若期间 AI 有新输出，自动显示"你不在时发生了啥"
  useAwaySummary({
    cards: store.state.cards,
    running: store.state.running,
    onSummary: (text) => store.addSystemCard(text, 'info'),
  });

  // 初始化 meta + 注入 BTW 系统提示（默认开启）
  useEffect(() => {
    (async () => {
    store.dispatch({ type: 'setMeta', patch: { model, sessionId, branch } });
    setRuntimeModel(model);  // 会话恢复时同步运行时模型
    // 插件系统：启动时加载所有插件（bundled/local/project/npm）
    initializePlugins().catch((e) => {
      process.stderr.write(`[plugin] 启动加载失败: ${e?.message || e}\n`);
    });
    // 注入 btw 系统提示，让主 agent 自动判断何时查资料
    (agentStateRef.current as any).injectedSystemPrompt = buildBtwSystemPrompt();
    // 新对话：空记忆（用户明确要求：新对话就是新对话，无任何记忆）
    //   - 项目记忆由 main.ts 检测到用户消息涉及项目时自动加载注入
    //   - 接力时 memoryDoc 已在 handoff 里，自然共享
    // 恢复会话：加载历史消息 + memoryDoc 到 agentState
    if (resumeData) {
      agentStateRef.current.messages = resumeData.messages ?? [];
      agentStateRef.current.plan = resumeData.plan ?? null;
      agentStateRef.current.memoryDoc = resumeData.memoryDoc ?? createEmptyMemoryDoc();
      // 恢复卡片流：优先用保存的 cards 快照（样式与实时输出 100% 一致），
      // 旧会话无快照则回退到 rebuildCardsFromMessages（从 messages 重建）。
      const savedCards = Array.isArray(resumeData.cards) ? resumeData.cards : null;
      if (savedCards && savedCards.length > 0) {
        // 快照已含全部卡片（含历史 plan 卡）→ 直接还原，不重复加 plan
        store.dispatch({ type: 'setMeta', patch: { cards: savedCards } });
      } else {
        rebuildCardsFromMessages(store, resumeData.messages ?? []);
        if (resumeData.plan) {
          store.addPlanCard(resumeData.plan.title, resumeData.plan.steps);
        }
      }
      store.addSystemCard(
        `已恢复会话: ${resumeData.name || sessionId} · ${resumeData.messages?.length ?? 0} 条消息`,
        'info',
      );
    } else {
      // 新对话：完全空记忆，不加载磁盘
      agentStateRef.current.messages = [];
      agentStateRef.current.memoryDoc = createEmptyMemoryDoc();
    }
    // 查询 DeepSeek 账户余额
    store.dispatch({ type: 'setMeta', patch: { balanceLoading: true } });
    fetchDeepSeekBalance().then((bal) => {
      store.dispatch({
        type: 'setMeta',
        patch: { balance: bal?.balance, balanceLoading: false },
      });
    });
    })();  // 闭合 async IIFE
  }, [model, sessionId, branch]);

  // ── 余额实时刷新：每 30 秒 + 每次 agent turn 结束后刷新 ──
  // 修复用户问题：网页看是 0.99，TUI 还显示 1.23
  // 原因：原代码只在启动时查一次，不刷新 → 长时间运行后余额显示陈旧
  const refreshBalance = useCallback(() => {
    fetchDeepSeekBalance().then((bal) => {
      if (bal) {
        store.dispatch({
          type: 'setMeta',
          patch: { balance: bal.balance, balanceLoading: false },
        });
      }
    }).catch(() => {});
  }, [store]);
  useEffect(() => {
    // 每 30 秒静默刷新一次（不打扰用户，无 loading 状态）
    const id = setInterval(refreshBalance, 30_000);
    return () => clearInterval(id);
  }, [refreshBalance]);

  // 监听终端大小变化（ink 会自动处理，但我们需要触发重渲染）
  useEffect(() => {
    const onResize = () => {
      // 主屏模式下 ink 重绘是"覆盖上一帧"：最大化时旧的小帧残留在上方，
      // 新的大帧从旧帧底部起绘 → Composer 跑到屏幕中间。
      // 清屏 + 回原点让 ink 从可见区顶部重绘整帧，Composer 始终贴底。
      // （\x1b[2J 只清可见区，不影响上方 scrollback）
      process.stdout.write('\x1b[2J\x1b[H');
      store.dispatch({ type: 'setMeta', patch: {} });
    };
    process.stdout.on('resize', onResize);
    return () => { process.stdout.off('resize', onResize); };
  }, []);

  // 💰 防烧钱：进程退出时统一清理所有后台任务
  // 用户叉掉终端窗口（SIGHUP）或 Ctrl+C 退出时，必须：
  //   1. 取消所有 sleep/wait（防 setTimeout 触发唤醒）
  //   2. 停止所有 monitor（防 watchFile 继续读文件）
  //   3. 标记 aborted（agentActivity 已注册，但这里再保底）
  // 注意：cron 已持久化到磁盘，下次启动时只列表不调度（见下方 listCrons 改动）
  useEffect(() => {
    const cleanup = () => {
      try {
        cancelAllSleeps();
        for (const m of listActiveMonitors()) {
          try { m.stop(); } catch {}
        }
      } catch {}
    };
    // 叉掉窗口：SIGHUP（Windows 下是直接关闭，process.exit 也会触发 'exit'）
    process.on('SIGHUP', cleanup);
    process.on('SIGTERM', cleanup);
    // process.exit / Ctrl+C / ink 退出
    process.on('exit', cleanup);
    return () => {
      process.off('SIGHUP', cleanup);
      process.off('SIGTERM', cleanup);
      process.off('exit', cleanup);
    };
  }, []);

  // 键盘滚动由 useInput 统一处理（下方），这里不再用 process.stdin 监听
  // 避免两个监听器冲突导致按键被吞或重复触发

  // 监听 /resume 新窗口请求
  useEffect(() => {
    const onResume = (info: any) => {
      if (info.newWindow) {
        // 启动新终端窗口运行 fm --resume <id>
        const { spawn } = require('child_process') as typeof import('child_process');
        const cmd = process.platform === 'win32'
          ? spawn('cmd', ['/c', 'start', 'fm', '--resume', info.id], { detached: true, shell: true })
          : spawn('fm', ['--resume', info.id], { detached: true, shell: true });
        cmd.unref();
        store.addSystemCard(`已在新窗口打开会话 ${info.id}`);
      } else if (info.data) {
        // 当前窗口恢复：加载历史消息 + 重建卡片流
        const msgs = info.data.messages ?? []
        agentStateRef.current.messages = msgs;
        agentStateRef.current.plan = info.data.plan ?? null;
        if (info.data.memoryDoc) agentStateRef.current.memoryDoc = info.data.memoryDoc;
        store.dispatch({ type: 'clear' });

        // 恢复卡片流：优先用 cards 快照（样式与实时一致），否则从 messages 重建
        const savedCards = Array.isArray(info.data.cards) ? info.data.cards : null;
        if (savedCards && savedCards.length > 0) {
          store.dispatch({ type: 'setMeta', patch: { cards: savedCards } });
        } else {
          rebuildCardsFromMessages(store, msgs);
          if (info.data.plan) {
            store.addPlanCard(info.data.plan.title, info.data.plan.steps);
          }
        }

        store.addSystemCard(`已恢复会话 · ${msgs.length} 条消息`, 'info');
      }
    };
    process.on('fm:resume', onResume);
    return () => { process.off('fm:resume', onResume); };
  }, []);

  // 全局键盘：仅 Ctrl+C（滚动交给终端原生 scrollback）
  useInput((input, key) => {
    // PTY 活跃时：所有键盘输入交给 PtyBridge 处理，全局 handler 跳过
    // （Ink 的 useInput 会同时触发所有注册的 handler，这里 early-return 避免 Ctrl+C 被双重处理）
    if (ptyManager.active && ptyManager.active.status === 'running') {
      return
    }
    // Ctrl+C：运行中 → 暂停并切断 AI API；
    // 空闲 → 静默无操作（终端在有选区时会原生 Ctrl+C 复制，不拦截、不提示，
    //   避免按 Ctrl+C 复制时弹"用 /exit 退出"卡片干扰；退出请用 /exit）
    if (key.ctrl && input === 'c') {
      if (store.state.running) {
        // 暂停 = 切断 AI API（abortController.abort 内部调 setAborted，
        // 所有进行中的 fetch 被 abort，后台 AI 调用跳过；再发消息时
        // runAgent 的 setActive(true) 自动清除 abort 重连）
        abortController.abort();
        store.dispatch({ type: 'setRunning', running: false });
        store.addSystemCard('已暂停 · AI 连接已切断 · 输入消息自动重连');
      }
      // 空闲：静默（交由终端原生复制 / 不打扰）
      return;
    }
    // F2：切换顶部状态栏可见性（用户按 F2 显隐，避免输出时干扰）
    if (input === '\x1b[12~' || input === '\x1bOQ') {
      store.dispatch({ type: 'toggleStatusRow' });
      return;
    }
  });

  // /clear 时清屏 + 清 scrollback + 重置成本追踪
  const clearEpoch = useAgentState((s) => s.clearEpoch);
  useEffect(() => {
    if (clearEpoch > 0) {
      process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
      resetCost();  // 重置会话成本统计
    }
  }, [clearEpoch]);

  // ── 休息提醒: 每 60 秒检查一次（凌晨/连续2小时），触发时调 AI 生成文案 ──
  useEffect(() => {
    const check = async () => {
      // 已显示或正在运行时不重复触发
      if (store.state.restReminder) return;
      const { trigger } = shouldRemind();
      if (!trigger) return;
      markReminded();
      const msg = await generateRestMessage();
      store.dispatch({ type: 'setMeta', patch: { restReminder: msg } as any });
    };
    check();  // 启动时先检查一次
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, [store]);

  const handleSubmit = useCallback(async (inputText: string) => {
    let text = inputText;
    // TIP 模式：用户有输入，重置 idle 计时
    markActivity();
    // 休息模式：记录用户活动时间戳（连续工作时长检测）
    markUserActivity();
    // 0a. Dude 交互模式：active 时，非斜杠输入直接派给 DudeSession
    //     用户打 /dude <想法> 后进入 active，后续普通消息也走 dude 调度
    //     直到 /dude off 结束
    if (!text.startsWith('/') && DudeSession.getStatus().active) {
      store.addUserCard(text);
      store.dispatch({ type: 'setRunning', running: true });
      try {
        await DudeSession.dispatch(text, store);
      } catch (err: any) {
        store.addErrorCard(`Dude 调度失败: ${err?.message || String(err)}`);
      } finally {
        store.dispatch({ type: 'setRunning', running: false });
      }
      return;
    }

    // 0. 斜杠命令：先走命令系统，不走 agent
    if (text.startsWith('/')) {
      const name = text.slice(1).split(/\s+/)[0] ?? '';
      const args = text.slice(1).split(/\s+/).slice(1);

      // /allowall：切换全局允许模式
      if (name === 'allowall') {
        allowAllMode.current = !allowAllMode.current;
        store.addUserCard(text);
        store.addSystemCard(
          allowAllMode.current
            ? '已开启全局允许模式 · 所有工具调用自动通过'
            : '已关闭全局允许模式 · 恢复交互式权限确认',
        );
        return;
      }

      const cmd = findCommand(name);
      if (!cmd) {
        store.addErrorCard(`未知命令: /${name}，输入 /help 查看可用命令`);
        return;
      }
      // 添加用户卡片显示命令
      store.addUserCard(text);
      store.dispatch({ type: 'setRunning', running: true });
      try {
        await cmd.handler({
          args,
          session: sessionManagerRef.current!,
          state: agentStateRef.current,
          setMode: (m) => { modeRef.current = m; },
          getMode: () => modeRef.current,
          store,
          injectMessage: (msg: string) => {
            // 命令产生消息 → 转交 agent（异步触发）
            setTimeout(() => handleSubmit(msg), 0);
          },
          injectSystemPrompt: (prompt: string) => {
            // 注入到 agentState（后续 agent 调用会带上）
            (agentStateRef.current as any).injectedSystemPrompt = prompt;
          },
        });
      } catch (err: any) {
        store.addErrorCard(`命令执行失败: ${err?.message || String(err)}`);
      } finally {
        store.dispatch({ type: 'setRunning', running: false });
      }
      return;
    }

    // 1. 添加用户卡片（controller 消息用橙色 CONTROLLER 标签）
    if (controllerMessageRef.current) {
      store.addCard({ id: `c-${Date.now()}`, kind: 'controller', text });
      controllerMessageRef.current = false;
    } else {
      store.addUserCard(text);
    }

    // 多模态：如果有暂存的图片，合并到本次消息文本
    // 调用方需把 data URL 转成多模态 content 数组；此处先以标记形式注入
    const pendingImg = pendingImageRef.current;
    if (pendingImg) {
      text = `${text}\n\n[attached image: ${pendingImg.mimeType}, ${(pendingImg.byteSize / 1024).toFixed(1)}KB, ${pendingImg.protocol}]\n${pendingImg.dataUrl}`;
      pendingImageRef.current = null;
    }
    store.dispatch({ type: 'setRunning', running: true });

    // 1.5 拦截 @mcp 调用：调 MCP → 把结果注入消息
    let finalText = text;
    if (/^@mcp\s+|^@[a-zA-Z0-9_-]+\s/.test(text.trim())) {
      const r = await handleMcpCall(text);
      if (r.handled) {
        if (r.message && r.message !== text) {
          // MCP 返回了增强消息 → 用增强后的消息继续
          finalText = r.message;
          if (r.result) {
            store.addSystemCard(`MCP 结果已注入上下文`);
          }
        } else if (r.message && !r.result) {
          // MCP 调用失败 → 显示错误，不调 agent
          store.addSystemCard(r.message);
          store.dispatch({ type: 'setRunning', running: false });
          return;
        }
      }
    }

    // 2. 准备 agent 回调
    const callbacks: AgentCallbacks = {
      onStream: (t: string, kind?: string) => {
        if (kind === 'reasoning') {
          // 推理过程：流式追加到 reasoning card
          if (!reasoningCardId.current) {
            reasoningCardId.current = store.addReasoningCard();
          }
          store.appendText(reasoningCardId.current, t);
        } else if (kind === 'system' || kind === 'info') {
          store.addSystemCard(t, 'info');
        } else if (kind === 'error') {
          store.addSystemCard(t, 'error');
        } else {
          // 正文：流式追加到 streaming card
          if (!streamingCardId.current) {
            // 如果有 reasoning card，先收起它
            if (reasoningCardId.current) {
              store.finishCard(reasoningCardId.current, { streaming: false, collapsed: true });
              reasoningCardId.current = null;
            }
            streamingCardId.current = store.addStreamingCard(model);
          }
          store.appendText(streamingCardId.current, t);
        }
      },

      onToolStart: (tc: ToolCallT) => {
        // 如果有 streaming card，先标记完成
        if (streamingCardId.current) {
          store.finishCard(streamingCardId.current, { done: true });
          streamingCardId.current = null;
        }

        // 记录 toolName（供 onToolEnd 使用，ToolResult 不包含 toolName）
        if (tc.id) toolNameMap.current.set(tc.id, tc.name);

        // BTW 查资料：特殊处理，派子 agent，结果流式显示在 BtwCard
        if (tc.name === 'btw_lookup') {
          const query = (tc.args as any)?.query ?? '';
          const btwId = store.addBtwCard(query);
          toolCardIds.current.set(tc.id ?? 'btw', btwId);

          // 异步派子 agent 查资料
          runBtwLookup(query, agentStateRef.current, {
            onStream: (t) => store.appendText(btwId, t),
            onDone: (summary) => {
              store.finishCard(btwId, { streaming: false, collapsed: true, answer: summary });
            },
            onError: (err) => {
              store.finishCard(btwId, { streaming: false, collapsed: true, answer: `查询失败: ${err}` });
            },
          }).catch(() => {
            store.finishCard(btwId, { streaming: false, collapsed: true, answer: '查询异常' });
          });
          return;
        }

        const id = store.addToolCard(tc.name, tc.args || {});
        toolCardIds.current.set(tc.id ?? tc.name, id);
      },

      onToolEnd: (tr) => {
        const id = toolCardIds.current.get(tr.toolCallId ?? '');
        if (id) {
          const preview = typeof tr.output === 'string'
            ? tr.output.slice(0, 200)
            : JSON.stringify(tr.output).slice(0, 200);
          store.finishCard(id, {
            result: preview,
            isError: tr.isError,
          });
          toolCardIds.current.delete(tr.toolCallId ?? '');
        }
        // 安全感提示: 写文件操作后，底部常驻备份提示
        const toolName = toolNameMap.current.get(tr.toolCallId ?? '');
        const isFileTool = toolName && ['write_file', 'edit_file', 'create_file', 'delete_file', 'apply_patch'].includes(toolName);
        if (isFileTool && !tr.isError) {
          store.dispatch({ type: 'setMeta', patch: { safetyHint: '所有修改已自动备份，输入 /back 可一键回滚' } as any });
        }
        // 清理 toolName 记录（避免 Map 泄漏）
        if (tr.toolCallId) toolNameMap.current.delete(tr.toolCallId);
      },

      onPermission: async (tc: ToolCallT) => {
        // /allowall 模式：全部自动允许
        if (allowAllMode.current) return true;
        // 已永久允许的工具：直接放行（查 ~/.fm/permissions.json，跨会话生效）
        if (isAlwaysAllowed(tc.name)) return true;

        // 生成简短描述
        const summary = formatToolSummary(tc);
        const cardId = store.addPermissionCard(tc.name, summary);

        // 等待用户决定（通过 Promise）
        return new Promise<boolean>((resolve) => {
          pendingPermission.current = { cardId, resolve };
        });
      },

      onRelay: (handoff) => {
        store.addSystemCard(
          `上下文接力 · 摘要: ${(handoff.conversationSummary || '').slice(0, 60)} · Token: ${handoff.tokenCount ?? 'N/A'}`,
        );
      },

      onTrace: (event: string, data: any) => {
        if (event === 'token_usage' && data) {
          // 计算本轮成本（CNY）
          const turnCost = calcCostCny(
            model,
            data.inputTokens || 0,
            data.outputTokens || 0,
            data.promptCacheHitTokens ?? 0,
          );
          store.addUsageCard({
            model,
            inputTokens: data.inputTokens || 0,
            outputTokens: data.outputTokens || 0,
            totalTokens: data.totalTokens || 0,
            cacheHitTokens: data.promptCacheHitTokens,
            cacheMissTokens: data.promptCacheMissTokens,
            costUsd: turnCost,
          });
          // 更新 cache hit
          const total = (data.promptCacheHitTokens ?? 0) + (data.promptCacheMissTokens ?? 0);
          if (total > 0) {
            store.dispatch({
              type: 'setMeta',
              patch: { cacheHit: (data.promptCacheHitTokens ?? 0) / total },
            });
          }
          // 累加会话成本，并从余额扣除
          const newSessionCost = (store.state.sessionCost || 0) + turnCost;
          const currentBalance = store.state.balance;
          store.dispatch({
            type: 'setMeta',
            patch: {
              sessionCost: newSessionCost,
              turnCost,
              balance: currentBalance != null ? Math.max(0, currentBalance - turnCost) : undefined,
            },
          });

          // 统一成本追踪（ralph --max-cost 依赖此累加器）
          recordTurnWithRalph(model, {
            inputTokens: data.inputTokens || 0,
            outputTokens: data.outputTokens || 0,
            cacheReadTokens: data.promptCacheHitTokens ?? 0,
            cacheCreationTokens: data.promptCacheMissTokens ?? 0,
          });
        }
      },

      onMemoryStatus: (status, summary) => {
        if (status === 'start') {
          store.addSystemCard('记忆子 Agent 工作中');
        } else if (status === 'done' && summary) {
          store.addSystemCard(`记忆更新: ${summary}`);
        }
      },

      onPlanStep: (plan) => {
        // 计划表融入 AI 输出流（像 Claude 的 todo list）：
        //   1. 第一次 onPlanStep → 推入一张 PlanCard 到卡片流
        //   2. 后续每次推进 → 更新同一张 PlanCard（已完成的显示 ✓）
        //   3. 不再用固定的 PlanBox 边栏
        const doneCount = plan.steps.filter((s) => s.status === 'done').length;
        const steps = plan.steps.map((s) => ({
          id: s.id,
          title: s.description,
          status: s.status as 'pending' | 'in_progress' | 'done',
        }));

        // 同步更新顶条 plan 元数据（兼容旧 UI，不冲突）
        store.dispatch({
          type: 'setMeta',
          patch: {
            plan: {
              title: plan.title,
              steps,
              doneCount,
              totalCount: plan.steps.length,
            },
          },
        });

        // 推入/更新卡片流中的 PlanCard
        if (planCardId.current) {
          // 已有 PlanCard → 原地更新（保持位置，已完成的显示 ✓）
          store.updateCard(planCardId.current, { title: plan.title, steps });
        } else {
          // 首次：推入新 PlanCard 到卡片流
          planCardId.current = store.addPlanCard(plan.title, steps);
        }
      },

      onContext: (usage, round) => {
        store.dispatch({
          type: 'setMeta',
          patch: { contextUsage: usage, contextRound: round },
        });
        // ── 自适应压缩提示：接近统一行动阈值(70%)且未提示过 → 提示用户手动压缩 ──
        // 新设计: 70% 自动按模式走 compact/relay，此处 60% 提前提示用户可手动 /compact
        if (isAutoCompactEnabled() && usage >= 60 && !compactHintedRef.current) {
          compactHintedRef.current = true;
          store.addSystemCard(
            `[compact] 上下文已用 ${Math.round(usage)}%，接近自动行动阈值(70%)\n  建议输入 /compact 手动压缩，或继续工作让系统自动处理\n  （/compact auto off 可关闭此提示）`,
            'warn',
          );
        }
      },

      signal: abortController.createSignal(() => {
        // 中断：标记当前卡片为 aborted
        if (streamingCardId.current) {
          store.finishCard(streamingCardId.current, { done: true, aborted: true });
          streamingCardId.current = null;
        }
        if (reasoningCardId.current) {
          store.finishCard(reasoningCardId.current, { streaming: false, aborted: true, collapsed: true });
          reasoningCardId.current = null;
        }
        store.addSystemCard('操作已中断');
      }),
    };

    // 3. 运行 agent
    try {
      // Chunk/Skill 预检：命中则显示系统消息标记
      const match = matchChunkAndSkill(finalText);
      if (match.chunk) {
        store.addSystemCard(`▸ 模板: ${match.chunk.name}`);
      }
      if (match.skill) {
        store.addSystemCard(`▸ 方法论: ${match.skill.name}`);
      }
      const taskStartTime = Date.now();
      taskStartTimeRef.current = taskStartTime;
      taskHadErrorRef.current = false;
      compactHintedRef.current = false;
      // 新一轮任务：重置 PlanCard ID，这样 onPlanStep 会推入新卡片
      planCardId.current = null;
      // ─── Chunks 模式：新一轮开始，自增轮次号 ───
      incrementRound();
      const result = await runAgent(finalText, { ...agentStateRef.current, plusMode: store.state.plusMode, workflowLevel: ((store.state as any).workflowLevel ?? 1) as 1 | 2 | 3 }, callbacks);
      if (result) {
        agentStateRef.current = {
          messages: result.messages,
          plan: result.plan,
          memoryDoc: result.memoryDoc,
        };
        // 更新上下文用量
        store.dispatch({
          type: 'setMeta',
          patch: { contextUsage: result.contextUsage },
        });

        // 多模式: 保存当前 thread 的消息（用于切换后恢复）
        saveThreadMessages(result.messages, result.plan, result.memoryDoc);

        // Ralph 循环：检测 <promise> 信号
        if (isRalphRunning()) {
          const lastAssistant = result.messages[result.messages.length - 1];
          if (lastAssistant?.role === 'assistant') {
            await handleRalphPromise(lastAssistant.content);
          }
        }
        // 计划最终状态：PlanCard 已在卡片流显示完成态，这里只同步元数据
        // （顶条 StatusRow 可能仍引用 plan，保持兼容；全部完成则清空顶条 plan）
        if (result.plan && result.plan.steps.every((s) => s.status === 'done')) {
          store.dispatch({ type: 'setMeta', patch: { plan: null } });
        } else if (result.plan) {
          const doneCount = result.plan.steps.filter((s) => s.status === 'done').length;
          const steps = result.plan.steps.map((s) => ({
            id: s.id,
            title: s.description,
            status: s.status as 'pending' | 'in_progress' | 'done',
          }));
          store.dispatch({
            type: 'setMeta',
            patch: { plan: { title: result.plan.title, steps, doneCount, totalCount: result.plan.steps.length } },
          });
        }
      }
    } catch (err: any) {
      taskHadErrorRef.current = true;
      store.addErrorCard(`Agent 运行失败: ${err?.message || String(err)}`);
    } finally {
      // 收尾：标记当前卡片完成
      if (streamingCardId.current) {
        store.finishCard(streamingCardId.current, { done: true });
        streamingCardId.current = null;
      }
      if (reasoningCardId.current) {
        store.finishCard(reasoningCardId.current, { streaming: false, collapsed: true });
        reasoningCardId.current = null;
      }
      store.dispatch({ type: 'setRunning', running: false });

      // ─── 声音/触觉反馈：任务结束时通知用户 ───
      try {
        const { notifyTaskEnd, toneOnReply } = require('../services/feedback.js');
        const durationMs = Date.now() - taskStartTimeRef.current;
        const hadTools = toolCardIds.current.size > 0;
        const ok = !taskHadErrorRef.current;
        // 1. 每次回复都响轻柔提示音（/toneon /toneoff 控制，默认开）
        toneOnReply();
        // 2. 任务级反馈：长任务完成音、失败震动（与 toneOnReply 独立，不冲突）
        notifyTaskEnd({ ok, durationMs, hadTools });
      } catch { /* feedback 模块缺失不影响主流程 */ }

      // ─── Chunks 模式：每轮结束自动生成可复用总结 ───
      // AI 分析本轮对话，提取值得复用的功能/样式/逻辑
      // 生成后渲染 ChunkSummaryCard（墨绿色主题）
      // 💰 防烧钱：暂停后不跑 chunk summary + title（避免后台烧 API）
      //   修复用户问题：暂停后余额 0.99 → 0.72
      //   原因：main.ts 后台任务 + 这里 chunkSummary/title 都还在烧 API
      const { isAborted } = require('../services/agentActivity.js');
      const wasAborted = !!isAborted?.();
      if (!wasAborted) {
        try {
          const roundCtx = extractRoundContext(agentStateRef.current.messages);
          // 异步生成总结，不阻塞 UI
          generateRoundSummary(roundCtx).then((summary) => {
            if (summary && summary.items.length > 0) {
              store.addChunkSummaryCard(summary.round, summary.items);
            }
          }).catch(() => { /* 总结失败不影响主流程 */ });
        } catch { /* chunkSummary 模块缺失不影响主流程 */ }
      }

      // 自动生成会话标题（异步，不阻塞 UI）
      // 💰 防烧钱：暂停后不生成标题（避免后台烧 API）
      const msgs = agentStateRef.current.messages;
      // 首次发消息：如果是新会话，生成真实 ID（保证 /resume 能找到）
      if (msgs.length >= 2 && currentSessionIdRef.current === 'new') {
        currentSessionIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        store.dispatch({ type: 'setMeta', patch: { sessionId: currentSessionIdRef.current } });
      }
      const sid = currentSessionIdRef.current;
      // 持久化会话：即使暂停也保存（避免丢消息），但标题生成调 API 跳过
      if (msgs.length >= 2 && sid !== 'new') {
        // 连同 cards 快照一起存：resume 时直接还原，样式与实时输出 100% 一致
        saveCurrentSession(sid, msgs, agentStateRef.current.plan, agentStateRef.current.memoryDoc, undefined, process.cwd(), store.state.cards).catch(() => {});
        if (!wasAborted) {
          generateSessionTitle(msgs, model).then((title) => {
            if (title) updateSessionTitle(sid, title);
          });
        }
      }

      // ── 余额刷新：每轮 agent 结束后立即刷新（保证顶条数字最新）──
      // 修复用户问题：任务暂停后余额 0.99 → 0.72，但顶条不刷新
      // 原因：后台异步任务（memory/title/episodic）持续在烧 token，
      //       顶条不刷新 → 用户看到的还是任务结束前的余额
      refreshBalance();
    }
  }, [store, model, refreshBalance]);

  // ── Wi-Fi 遥控器事件监听 ──
  useEffect(() => {
    const onText = (text: string) => {
      // 遥控器文本 → 标记为 controller 消息 → 走正常 agent 流程
      controllerMessageRef.current = true;
      handleSubmit(text);
    };

    // ─── 多模态：监听终端粘贴的图片 ───
    // iTerm2 OSC 1337 / Kitty graphics 协议自动识别
    // 检测到图片 → 用 [image] 标记触发 agent（agent 通过 file 工具或 vision 处理）
    let imageListener: { start: () => void; stop: () => void; onImage: (cb: (img: any) => void) => void } | null = null;
    try {
      const { createImageInputListener } = require('../core/agent/imageInput.js');
      const listener = createImageInputListener();
      listener.onImage((img: any) => {
        store.addSystemCard(
          `[图片已捕获] ${img.protocol} · ${img.mimeType} · ${(img.byteSize / 1024).toFixed(1)}KB\n` +
          `已注入下一轮对话（共 ${img.byteSize} 字节 base64）`
        );
        // 把图片作为 user message 注入到对话（agent 端会通过文本感知）
        // 实际的多模态 API 调用需要前端 API client 支持，这里先打文本标记
        pendingImageRef.current = img;
      });
      listener.start();
      imageListener = listener;
    } catch { /* imageInput 模块缺失不影响主流程 */ }
    const onKey = (key: string) => {
      // 遥控器按键 → 模拟 stdin 输入
      const map: Record<string, string> = {
        up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C',
        enter: '\r', newline: '\r', escape: '\x1b', tab: '\t', backspace: '\x7f',
      };
      const seq = map[key];
      if (seq) {
        try { process.stdin.emit('data', Buffer.from(seq, 'utf8')); } catch {}
      }
    };
    const onPause = () => {
      // 暂停 → 通知用户（实际中断由 Ctrl+C 处理）
      store.addSystemCard('遥控器暂停信号已收到');
    };
    process.on('fm:controller-text' as any, onText);
    process.on('fm:controller-key' as any, onKey);
    process.on('fm:controller-pause' as any, onPause);
    return () => {
      process.off('fm:controller-text' as any, onText);
      process.off('fm:controller-key' as any, onKey);
      process.off('fm:controller-pause' as any, onPause);
      // 多模态：解绑图片粘贴监听
      imageListener?.stop();
    };
  }, [handleSubmit, store]);

  // ── Ralph 自主循环：监听 continue 信号 + 成本累加 ──
  useEffect(() => {
    const onContinue = () => {
      // 自动注入下一个故事（用 /ralph continue 触发 runNextStory）
      handleSubmit('/ralph continue');
    };
    const onStoryDone = (info: any) => {
      if (info?.passed) {
        store.addSystemCard(`Ralph 故事 ${info.storyId} 通过验证\n${info.verify}`);
      } else {
        store.addSystemCard(`Ralph 故事 ${info.storyId} 验证失败\n${info.verify}`);
      }
    };

    // Ralph 启动/停止 → 挂载/卸载成本累加器（/ralph --max-cost 依赖）
    const onRalphStart = (session: any) => {
      if (session?.maxCost > 0) {
        attachRalphCostTracker({
          add: (cost: number) => {
            session.costAccumulated = (session.costAccumulated || 0) + cost;
          },
        });
      }
    };
    const onRalphStop = () => {
      detachRalphCostTracker();
    };

    process.on('fm:ralph-continue' as any, onContinue);
    process.on('fm:ralph-story-done' as any, onStoryDone);
    process.on('fm:ralph-story-start' as any, onRalphStart);
    process.on('fm:ralph-stop' as any, onRalphStop);
    return () => {
      process.off('fm:ralph-continue' as any, onContinue);
      process.off('fm:ralph-story-done' as any, onStoryDone);
      process.off('fm:ralph-story-start' as any, onRalphStart);
      process.off('fm:ralph-stop' as any, onRalphStop);
      detachRalphCostTracker();  // 组件卸载也卸载累加器
    };
  }, [handleSubmit, store]);

  // ── AI 等待/休眠机制：监听唤醒事件 ──
  useEffect(() => {
    // 💰 防烧钱：启动时只列出持久化 cron，不自动调度
    // 用户曾经让 AI 创建过 cron 却忘了删，自动恢复会在后台默默调 API 烧钱
    // 改为：显示列表 + 提示用户用 /sleep 查看，/cron resume <id> 显式恢复
    const pendingCrons = listCrons();
    if (pendingCrons.length > 0) {
      const list = pendingCrons.map(c => {
        const sched = c.schedule.type === 'interval'
          ? `每 ${c.schedule.seconds ?? 0}s`
          : c.schedule.at ? `于 ${new Date(c.schedule.at).toLocaleString()}` : '一次性';
        return `  • ${c.id} · ${sched} · ${c.message.slice(0, 40)}`;
      }).join('\n');
      store.addSystemCard(
        `⚠️ 检测到 ${pendingCrons.length} 个持久化定时任务（未自动启动，防止后台烧钱）\n${list}\n\n` +
        `用 /sleep 查看详情，或手动恢复：\n` +
        `  /cron resume <id>  恢复某个\n` +
        `  /cron resume all   恢复全部\n` +
        `  /cron delete <id>  删除某个`
      );
    }

    // 唤醒事件 → 仅显示通知，不自动注入消息调 API
    // 之前的逻辑是 cron 一触发就 handleSubmit → 调 agent → 烧钱
    // 现在：用户必须主动 /resume 才让 agent 处理累积的唤醒消息
    const offWakeup = onWakeup((e) => {
      const reasonText = e.reason === 'timer' ? '定时唤醒'
        : e.reason === 'command' ? '命令完成'
        : e.reason === 'file' ? '文件触发'
        : '监控触发';
      store.addSystemCard(
        `⏰ ${reasonText}\n${e.message.split('\n')[0]}\n\n` +
        `（未自动调用 AI · 输入 /resume 让 AI 处理，或忽略）`
      );
    });

    // 监控行 → 流式显示（不注入 AI，只显示）
    const offMonitor = onMonitorLine((id, line) => {
      store.addSystemCard(`📡 [monitor ${id.slice(-4)}] ${line}`);
    });

    return () => {
      offWakeup();
      offMonitor();
    };
  }, [handleSubmit, store]);

  // ── 多模式: thread 切换恢复上下文 + 主线保护 + 通知 + ask_user ──
  useEffect(() => {
    initMode();

    // thread 切换 → 恢复该 thread 的消息历史
    const onThreadSwitch = (info: any) => {
      const { messages, plan, memoryDoc } = loadThreadMessages();
      agentStateRef.current = {
        ...agentStateRef.current,
        messages: messages.length > 0 ? messages : agentStateRef.current.messages,
        plan: plan ?? agentStateRef.current.plan,
        memoryDoc: memoryDoc ?? agentStateRef.current.memoryDoc,
      };
      const tid = info?.threadId ?? 'main';
      store.addSystemCard(`🔄 已切换到 thread: ${tid}\n上下文已${messages.length > 0 ? '恢复' : '清空'}`);
    };

    // 主线保护：写文件前警告
    const onMainWarn = (info: any) => {
      const check = checkMainProtection(info?.path);
      if (check.warn) {
        store.addSystemCard(check.message!);
      }
    };

    // 桌面通知 → TUI 也显示
    const onNotification = (n: any) => {
      store.addSystemCard(`🔔 ${n.title}\n${n.body}`);
    };

    // ask_user → 弹出 TUI 选择窗（↑↓ 选择，Enter 确认）
    const onAskUser = (q: any) => {
      store.dispatch({
        type: 'setMeta',
        patch: { askUserQuestion: q } as any,
      });
    };

    process.on('fm:thread-switch' as any, onThreadSwitch);
    process.on('fm:main-protect' as any, onMainWarn);
    process.on('fm:notification' as any, onNotification);
    process.on('fm:ask-user' as any, onAskUser);

    return () => {
      process.off('fm:thread-switch' as any, onThreadSwitch);
      process.off('fm:main-protect' as any, onMainWarn);
      process.off('fm:notification' as any, onNotification);
      process.off('fm:ask-user' as any, onAskUser);
    };
  }, [store]);

  // ── TIP 模式：启动 idle 检测器 ──
  // 用户空闲超过阈值时，自动推荐一条命令
  // 用 AdCard（淡蓝色 TIP 块），不显示成 SYSTEM
  // 仅在 AI 不工作（running=false）时推送，避免打扰
  useEffect(() => {
    const formatAd = (ad: AdItem): string => {
      const lines = [ad.title, ``, ad.description];
      if (ad.example) lines.push(``, `  ${ad.example}`);
      return lines.join('\n');
    };
    startAdWatcher((ad) => {
      // AI 正在工作时不推送正文 TIP（避免打扰）
      if (store.state.running) return;
      store.addAdCard(formatAd(ad), ad.command);
    });
    return () => stopAdWatcher();
  }, [store]);

  // StatusRow 可见性：用户按 F2 切换。运行中也保持可见（不再自动隐藏）
  // —— 理由：隐藏会让整体布局抖动，破坏 Composer 光标行的底部定位计算，
  //         导致拼音光标错位/双光标；且运行中保留状态行信息更直观（spinner + 余额）。
  const statusRowVisible = useAgentState((s) => s.statusRowVisible);
  const running = useAgentState((s) => s.running);
  const showStatus = statusRowVisible;

  // 布局采用 ccm2 FullscreenLayout 模式：
  //   - 顶部 StatusRow + PromptBreadcrumb 用 flexShrink={0} 固定，永远可见
  //   - 中间 CardStream 用 flexGrow={1} 自动撑满剩余空间，overflow=hidden
  //   - 底部 Composer 区用 flexShrink={0} 固定，永远贴底
  //   不再手算 cardStreamHeight：ink yoga 会自动算剩余空间，
  //   且能正确响应 Composer 多行变高、状态栏开关等动态变化。

  return (
    <Box flexDirection="column" height={rows}>
      {/* 插件插槽：App 顶部（在 StatusRow 之上）*/}
      <AppTopSlot />
      {/* 顶部：状态栏（DeepSeek 余额/token/上下文）— F2 切换，running 时自动隐藏 */}
      {/* flexShrink={0}：固定顶部，AI 输出再多也不挤压 */}
      {showStatus && <Box flexShrink={0}><StatusRow /><StatusBarRightSlot /></Box>}
      {/* 顶部面包条：当前/上一个用户提示词（滚动回顾用） */}
      <Box flexShrink={0}><PromptBreadcrumb /></Box>
      {/* 插件插槽：卡片流之前 */}
      <BeforeCardsSlot />
      {/* 中部：卡片流（flexGrow 占满中间空间，顶底 flexShrink=0 固定） */}
      <CardStream onPermission={handlePermissionDecision} />
      {/* 插件插槽：卡片流之后 */}
      <AfterCardsSlot />
      {/* PTY 交互面板（有活跃 PTY 时显示，转发键盘输入） */}
      <PtyBridge />
      {/* 交互式覆盖层（会话选择/模型选择/配置向导） */}
      <Overlay />
      {/* 底部：输入框（flexShrink=0 始终贴底，不被挤压） */}
      <Box flexShrink={0} flexDirection="column">
        <GlowOverlay />
        {/* ask_user 弹窗（AI 主动提问时显示，↑↓ 选择，Enter 确认） */}
        {(store.state as any).askUserQuestion ? (
          <AskUserOverlay
            question={(store.state as any).askUserQuestion}
            onAnswer={(answer) => {
              process.emit('fm:ask-user-answer' as any, answer);
              store.dispatch({ type: 'setMeta', patch: { askUserQuestion: null } as any });
            }}
          />
        ) : null}
        <Composer
          onSubmit={handleSubmit}
          disabled={store.state.running || !!store.state.restReminder}
          placeholder={store.state.restReminder ? '按 i 确认休息提醒后继续输入' : '输入消息，Enter 发送，Shift+Enter 换行'}
        />
        {/* ═══ 输入框下方：TIP + 安慰话专用区（固定 1 行）═══
            - 模型名已移到顶部 StatusRow
            - 休息提醒（安慰话）也并入这里
            - 安全感提示合并到安慰话区（极淡色）
            - 插件可通过 footer slot 覆盖（FooterArea 自动判断）*/}
        <FooterArea original={<FooterBar />} />
      </Box>
      {/* 插件插槽：App 底部（最底）*/}
      <AppBottomSlot />
    </Box>
  );
}
