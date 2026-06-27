// ════════════════════════════════════════════════════════════
// hooks/useHistoryNavigation.ts — 输入历史导航（↑/↓ + Ctrl+P/N）
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code useHistorySearch + shell readline
//
// 行为：
//   - 首次按 ↑（单行时）：保存当前草稿，跳到最新一条历史
//   - 继续按 ↑：向更老移动
//   - 按 ↓：向更新移动，越过最新一条后恢复草稿
//   - Ctrl+P / Ctrl+N：任何时候都可用（不必单行）
//
// 数据持久化：历史仅存内存（关闭即清），上限 200 条
// ════════════════════════════════════════════════════════════
import { useCallback, useRef } from 'react';

export interface HistoryNavigationOptions {
  /** 上限条数，默认 200 */
  maxEntries?: number;
}

export interface HistoryNavigationApi {
  /** 记录一条新输入（去重：与最近一条相同则不记） */
  push: (text: string) => void;
  /** 上移（更老）；返回目标文本，或 null 表示到顶/无可导航 */
  navigateUp: (currentText: string) => string | null;
  /** 下移（更新）；返回目标文本，或 null 表示回到新输入 */
  navigateDown: () => string | null;
  /** 当前是否在浏览历史（不在新输入） */
  isBrowsing: () => boolean;
  /** 重置浏览状态（提交/清空时调用） */
  resetBrowsing: () => void;
  /** 取所有历史（只读） */
  list: () => readonly string[];
}

export function useHistoryNavigation(
  opts: HistoryNavigationOptions = {},
): HistoryNavigationApi {
  const max = opts.maxEntries ?? 200;
  const historyRef = useRef<string[]>([]);
  const historyIdx = useRef(-1);           // -1 = 新输入, >=0 = 浏览到第 N 条
  const draftSnapshot = useRef('');        // 浏览前保存的草稿

  const push = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    const hist = historyRef.current;
    if (hist[hist.length - 1] !== t) {
      hist.push(t);
      if (hist.length > max) hist.shift();
      historyRef.current = hist;
    }
    historyIdx.current = -1;
    draftSnapshot.current = '';
  }, [max]);

  const navigateUp = useCallback((currentText: string): string | null => {
    const hist = historyRef.current;
    if (hist.length === 0) return null;

    if (historyIdx.current === -1) {
      // 从新输入向上 → 保存草稿，定位到最新一条
      draftSnapshot.current = currentText;
      historyIdx.current = hist.length - 1;
    } else if (historyIdx.current > 0) {
      historyIdx.current -= 1;
    } else {
      return null;  // 已经到最老
    }
    return hist[historyIdx.current] ?? null;
  }, []);

  const navigateDown = useCallback((): string | null => {
    if (historyIdx.current === -1) return null;  // 已在最新
    const hist = historyRef.current;
    if (historyIdx.current < hist.length - 1) {
      historyIdx.current += 1;
      return hist[historyIdx.current] ?? null;
    }
    // 越过最新 → 恢复草稿
    historyIdx.current = -1;
    return draftSnapshot.current;
  }, []);

  const isBrowsing = useCallback(() => historyIdx.current !== -1, []);

  const resetBrowsing = useCallback(() => {
    historyIdx.current = -1;
    draftSnapshot.current = '';
  }, []);

  const list = useCallback(() => historyRef.current, []);

  return { push, navigateUp, navigateDown, isBrowsing, resetBrowsing, list };
}
