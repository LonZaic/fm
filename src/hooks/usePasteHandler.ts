// ════════════════════════════════════════════════════════════
// hooks/usePasteHandler.ts — 粘贴检测 + 长文本折叠
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code usePasteHandler 的核心思想：
//   - 用时序检测（连续输入 < 30ms）识别粘贴 vs 键盘
//   - 用缓冲累积 + setTimeout(30ms) 收集整个粘贴块
//   - 长文本（> 80 字符）折叠为 [头…尾] 显示
//
// 简化点：
//   - 不做剪贴板图片读取（fm-cli 暂无图片支持）
//   - 不做 bracketed paste mode（终端兼容性问题）
//   - 用时序检测 + Ctrl+V 标记双重判定
// ════════════════════════════════════════════════════════════
import { useCallback, useRef, useState } from 'react';

const PASTE_INPUT_GAP_MS = 30;        // 连续输入间隔 < 30ms 视为粘贴
const PASTE_BUFFER_DELAY_MS = 30;     // 缓冲累积等待
const PASTE_MODE_COOLDOWN_MS = 1500;  // 粘贴模式标记保持时间
const LONG_PASTE_THRESHOLD = 80;      // 超过 80 字符触发折叠显示

export interface PasteHandlerApi {
  /** 处理一次原始 input；返回应插入的文本（可能为空字符串表示"还在缓冲"） */
  handleInput: (input: string) => { insert: string; isPasting: boolean };
  /** 显式标记进入粘贴模式（Ctrl+V） */
  markPasteMode: () => void;
  /** 当前是否在粘贴模式 */
  isPasteMode: boolean;
  /** 长粘贴的折叠预览（如 "[ab…yz]"），无则 null */
  longPastePreview: string | null;
  /** 清空粘贴状态（backspace/submit 时） */
  reset: () => void;
}

/** 把长文本折叠为 [头…尾] */
function foldLongText(text: string): string {
  if (text.length <= 20) return text;
  return `[${text.slice(0, 2)}…${text.slice(-2)}]`;
}

export function usePasteHandler(): PasteHandlerApi {
  const [isPasteMode, setIsPasteMode] = useState(false);
  const [longPastePreview, setLongPastePreview] = useState<string | null>(null);
  const lastInputTime = useRef(0);
  const inputBuffer = useRef('');
  const pasteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pasteModeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const markPasteMode = useCallback(() => {
    setIsPasteMode(true);
    if (pasteModeTimer.current) clearTimeout(pasteModeTimer.current);
    pasteModeTimer.current = setTimeout(() => setIsPasteMode(false), PASTE_MODE_COOLDOWN_MS);
  }, []);

  const reset = useCallback(() => {
    inputBuffer.current = '';
    if (pasteTimer.current) {
      clearTimeout(pasteTimer.current);
      pasteTimer.current = null;
    }
    setLongPastePreview(null);
  }, []);

  const handleInput = useCallback((input: string): { insert: string; isPasting: boolean } => {
    const now = Date.now();
    const isFastInput = now - lastInputTime.current < PASTE_INPUT_GAP_MS;
    lastInputTime.current = now;

    if (isFastInput || isPasteMode) {
      // 累积到缓冲，等 30ms 收集完整个粘贴
      inputBuffer.current += input;
      if (pasteTimer.current) clearTimeout(pasteTimer.current);
      pasteTimer.current = setTimeout(() => {
        const buf = inputBuffer.current;
        inputBuffer.current = '';
        if (buf.length > 0) {
          // 长文本折叠预览
          if (buf.length > LONG_PASTE_THRESHOLD) {
            setLongPastePreview(foldLongText(buf));
          }
          setIsPasteMode(true);
          if (pasteModeTimer.current) clearTimeout(pasteModeTimer.current);
          pasteModeTimer.current = setTimeout(() => setIsPasteMode(false), PASTE_MODE_COOLDOWN_MS);
        }
      }, PASTE_BUFFER_DELAY_MS);
      // 返回空：本次不立即插入，等缓冲结束由调用方再触发
      return { insert: '', isPasting: true };
    }

    // 单字符 → 立即插入，无延迟
    setLongPastePreview(null);
    return { insert: input, isPasting: false };
  }, [isPasteMode]);

  return {
    handleInput,
    markPasteMode,
    isPasteMode,
    longPastePreview,
    reset,
  };
}
