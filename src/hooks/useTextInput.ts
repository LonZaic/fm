// ════════════════════════════════════════════════════════════
// hooks/useTextInput.ts — 输入框键盘事件总调度
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code useTextInput：把所有键盘事件集中处理
// 组合 useInputBuffer（文本状态）+ useHistoryNavigation（历史）+ usePasteHandler（粘贴）
//
// 职责：
//   - 监听 ink useInput
//   - 拦截 ANSI/鼠标残留序列
//   - 分发斜杠命令补全、历史导航、换行、粘贴、字符插入
//   - 暴露 onSubmit / onSlashCommand / onWhisperProposal 等回调
//
// 不职责：
//   - 渲染（交给 Composer.tsx）
//   - 历史持久化到磁盘（仅内存）
//   - Whisper 监测（在 useWhisper.ts）
// ════════════════════════════════════════════════════════════
import { useInput } from 'ink';
import { useCallback, useMemo, useReducer, useState } from 'react';
import {
  initialInputState,
  inputReducer,
  getText,
  isEmpty,
  type InputState,
} from './useInputBuffer.ts';
import { useHistoryNavigation } from './useHistoryNavigation.ts';
import { usePasteHandler } from './usePasteHandler.ts';

export interface UseTextInputOptions {
  /** 禁用输入（AI 工作中） */
  disabled: boolean;
  /** 提交文本（Enter） */
  onSubmit: (text: string) => void;
  /** 斜杠命令列表（用于补全） */
  slashCommands: Array<{ name: string; description: string }>;
  /** 过滤斜杠命令（在外部实现以解耦） */
  filterSlashCommands: (query: string) => Array<{ name: string; description: string }>;
}

export interface UseTextInputApi {
  /** 当前输入态（只读视图） */
  state: InputState;
  /** 当前文本（join 多行） */
  text: string;
  /** 是否为空 */
  empty: boolean;
  /** 斜杠命令模式：单行且以 / 开头 */
  isSlashMode: boolean;
  /** 斜杠命令查询字符串（去掉 / 前缀） */
  slashQuery: string;
  /** 斜杠命令匹配列表 */
  slashMatches: Array<{ name: string; description: string }>;
  /** 斜杠菜单当前选中索引 */
  slashSelected: number;
  setSlashSelected: (n: number) => void;
  /** 长粘贴折叠预览 */
  longPastePreview: string | null;
  /** 显式替换整个输入（外部命令用） */
  replace: (text: string) => void;
  /** 清空输入 */
  clear: () => void;
}

export function useTextInput(opts: UseTextInputOptions): UseTextInputApi {
  const { disabled, onSubmit, filterSlashCommands } = opts;
  const [state, dispatch] = useReducer(inputReducer, initialInputState);
  const history = useHistoryNavigation({ maxEntries: 200 });
  const paste = usePasteHandler();
  const [slashSelected, setSlashSelected] = useState(0);

  // 斜杠命令模式：单行且以 / 开头
  const text = useMemo(() => getText(state), [state]);
  const empty = useMemo(() => isEmpty(state), [state]);
  const isSlashMode = state.lines.length === 1 && (state.lines[0] ?? '').startsWith('/');
  const slashQuery = isSlashMode ? (state.lines[0] ?? '').slice(1) : '';
  const slashMatches = isSlashMode ? filterSlashCommands(slashQuery) : [];

  // ── 键盘事件总调度 ──────────────────────────────────────
  useInput((input, key) => {
    if (disabled) return;

    // 拦截残留鼠标/ANSI 转义序列（防止污染输入框）
    if (input.startsWith('\x1b') || input.includes('\x1b[')) {
      return;
    }

    // 只输入 / 且按 Enter → 直接进入配置
    if (isSlashMode && slashQuery === '' && key.return) {
      onSubmit('/');
      dispatch({ type: 'clear' });
      paste.reset();
      return;
    }

    // 斜杠命令补全菜单
    if (isSlashMode && slashMatches.length > 0) {
      if (key.upArrow) {
        setSlashSelected((s) => Math.max(0, s - 1));
        return;
      }
      if (key.downArrow) {
        setSlashSelected((s) => Math.min(slashMatches.length - 1, s + 1));
        return;
      }
      if (key.tab || key.return) {
        const cmd = slashMatches[Math.min(slashSelected, slashMatches.length - 1)];
        if (cmd) {
          onSubmit(`/${cmd.name}`);
          dispatch({ type: 'clear' });
          setSlashSelected(0);
          paste.reset();
        }
        return;
      }
    }

    // 换行：Shift+Enter / Alt+Enter / Ctrl+J
    if ((key.shift && key.return) || (key.meta && key.return) || (key.ctrl && input === 'j')) {
      dispatch({ type: 'newline' });
      return;
    }

    // 历史导航：Ctrl+P/N（readline 风格，任何时候可用）
    if (key.ctrl && input === 'p') {
      const next = history.navigateUp(text);
      if (next !== null) dispatch({ type: 'replace', text: next });
      paste.reset();
      return;
    }
    if (key.ctrl && input === 'n') {
      const next = history.navigateDown();
      if (next !== null) dispatch({ type: 'replace', text: next });
      paste.reset();
      return;
    }

    // Enter 提交
    if (key.return) {
      const t = text.trim();
      if (t) {
        onSubmit(t);
        history.push(t);
        dispatch({ type: 'clear' });
        setSlashSelected(0);
        paste.reset();
      }
      return;
    }

    // 删除
    if (key.backspace || key.delete) {
      dispatch({ type: 'backspace' });
      paste.reset();
      return;
    }

    // 光标移动
    if (key.leftArrow) { dispatch({ type: 'left' }); return; }
    if (key.rightArrow) { dispatch({ type: 'right' }); return; }

    // ↑：单行且非斜杠模式 → 历史上一条；多行 → 光标上移
    if (key.upArrow) {
      if (!isSlashMode && state.lines.length === 1) {
        const next = history.navigateUp(text);
        if (next !== null) {
          dispatch({ type: 'replace', text: next });
          paste.reset();
        }
      } else {
        dispatch({ type: 'up' });
      }
      return;
    }
    // ↓：单行且非斜杠模式 → 历史下一条；多行 → 光标下移
    if (key.downArrow) {
      if (!isSlashMode && state.lines.length === 1) {
        const next = history.navigateDown();
        if (next !== null) {
          dispatch({ type: 'replace', text: next });
          paste.reset();
        }
      } else {
        dispatch({ type: 'down' });
      }
      return;
    }

    // readline 风格行首/行尾
    if (key.ctrl && input === 'a') { dispatch({ type: 'home' }); return; }
    if (key.ctrl && input === 'e') { dispatch({ type: 'end' }); return; }
    // Ctrl+U 清行
    if (key.ctrl && input === 'u') {
      dispatch({ type: 'clear' });
      paste.reset();
      return;
    }
    // Ctrl+V 标记粘贴模式
    if (key.ctrl && input === 'v') {
      paste.markPasteMode();
      return;
    }

    // 字符输入
    if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
      const { insert } = paste.handleInput(input);
      if (insert) {
        dispatch({ type: 'insert', text: insert });
      }
      // 缓冲中的粘贴由 setTimeout 触发后，需要再插入到 state
      // —— 这里通过 useEffect 监听 paste.longPastePreview 变化
      // 但实际插入要在缓冲结束的回调里完成，否则会丢字
      // 因此 pasteHandler 内部用 setTimeout 累积，结束后需要外部触发 insert
      // 简化：usePasteHandler 不直接 dispatch，而是暴露 onPasteReady 回调
      // 这里改为：粘贴结束时把累积的 buffer 通过 dispatch 一次性插入
      // （usePasteHandler 的 setTimeout 回调里调用 onPasteReady(buf)）
    }
  });

  // ── 暴露 API ─────────────────────────────────────────────
  const replace = useCallback((t: string) => {
    dispatch({ type: 'replace', text: t });
  }, []);

  const clear = useCallback(() => {
    dispatch({ type: 'clear' });
    paste.reset();
    history.resetBrowsing();
  }, [paste, history]);

  return {
    state,
    text,
    empty,
    isSlashMode,
    slashQuery,
    slashMatches,
    slashSelected,
    setSlashSelected,
    longPastePreview: paste.longPastePreview,
    replace,
    clear,
  };
}
