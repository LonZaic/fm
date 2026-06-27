// ════════════════════════════════════════════════════════════
// hooks/useDoublePress.ts — 双击检测 hook（移植自 ccm2）
// ────────────────────────────────────────────────────────────
// 用于 Esc 双按清空输入、Ctrl+D 双按退出等场景。
// 第一次按时通知 UI 显示"再按一次"提示，超时后自动取消。
// ════════════════════════════════════════════════════════════
import { useCallback, useEffect, useRef } from 'react';

export const DOUBLE_PRESS_TIMEOUT_MS = 800;

/**
 * 创建一个双击检测函数。
 *
 * @param setPending  通知 UI 显示/隐藏"再按一次"提示
 * @param onDoublePress 双击时执行（如清空输入、退出）
 * @param onFirstPress  （可选）首次按下时执行
 * @returns 触发函数，每次按键时调用
 */
export function useDoublePress(
  setPending: (pending: boolean) => void,
  onDoublePress: () => void,
  onFirstPress?: () => void,
): () => void {
  const lastPressRef = useRef<number>(0);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearTimeoutSafe = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = undefined;
    }
  }, []);

  // 卸载时清理
  useEffect(() => {
    return () => {
      clearTimeoutSafe();
    };
  }, [clearTimeoutSafe]);

  return useCallback(() => {
    const now = Date.now();
    const timeSinceLastPress = now - lastPressRef.current;
    const isDoublePress =
      timeSinceLastPress <= DOUBLE_PRESS_TIMEOUT_MS &&
      timeoutRef.current !== undefined;

    if (isDoublePress) {
      clearTimeoutSafe();
      setPending(false);
      onDoublePress();
    } else {
      onFirstPress?.();
      setPending(true);
      clearTimeoutSafe();
      timeoutRef.current = setTimeout(() => {
        setPending(false);
        timeoutRef.current = undefined;
      }, DOUBLE_PRESS_TIMEOUT_MS);
    }

    lastPressRef.current = now;
  }, [setPending, onDoublePress, onFirstPress, clearTimeoutSafe]);
}
