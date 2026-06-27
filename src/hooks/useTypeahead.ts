// ════════════════════════════════════════════════════════════
// hooks/useTypeahead.ts — 统一补全引擎（幽灵文本 + 菜单）
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useTypeahead，融合 fm-cli 现有 SlashCommandMenu + FileSuggestionMenu。
//
// 设计目标：
//   1. 统一补全来源：斜杠命令、@文件、历史输入、参数提示
//   2. 双模式呈现：
//      - 幽灵文本（ghost text）：单个高置信度建议，灰色显示，Tab 接受
//      - 菜单：多个建议列表，↑↓ 选择，Tab/Enter 补全
//   3. 上下文感知：
//      - 输入 / 开头 → 只补命令
//      - 输入 @ 开头 → 只补文件
//      - 输入普通文本 → 历史匹配（Ctrl+R 风格）
//   4. 零阻塞：所有补全计算 < 5ms，不打字延迟
//
// 用法：
//   const ta = useTypeahead({
//     input: text,             // 当前输入框文本
//     cursorOffset: col,       // 光标位置
//     history: historyRef.current,
//     cwd: process.cwd(),
//   });
//   // ta.ghostText: string | null   —— 幽灵文本（单个建议）
//   // ta.suggestions: Suggestion[]  —— 菜单列表（多个建议）
//   // ta.selectedIndex: number
//   // ta.selectNext(): void
//   // ta.selectPrev(): void
//   // ta.accept(): string | null    —— 接受当前选中/幽灵文本，返回补全后的完整输入
//   // ta.dismiss(): void
//   // ta.isVisible: boolean
// ════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listCommandNames } from '../commands/index.ts';
import { suggestFiles, matchFiles, scanWorkspace } from '../services/fileSuggestions.ts';
import type { FileSuggestionItem } from '../services/fileSuggestions.ts';

export type SuggestionType = 'command' | 'file' | 'history';

export interface Suggestion {
  id: string;
  type: SuggestionType;
  /** 补全后插入的完整文本（替换光标前的 token） */
  insertText: string;
  /** 菜单显示文本 */
  displayText: string;
  /** 副标题（描述/路径/时间） */
  subtitle?: string;
  /** 图标 */
  icon?: string;
  /** 置信度 0..1，≥0.9 才显示幽灵文本 */
  confidence: number;
}

export interface UseTypeaheadProps {
  /** 当前输入框完整文本 */
  input: string;
  /** 光标在 input 中的偏移（仅支持单行） */
  cursorOffset: number;
  /** 历史输入记录（已提交的） */
  history: string[];
  /** 工作目录（文件补全用） */
  cwd: string;
  /** 是否启用（输入框失焦时关闭） */
  enabled?: boolean;
}

export interface UseTypeaheadResult {
  /** 幽灵文本（单个高置信度建议的剩余部分） */
  ghostText: string | null;
  /** 菜单建议列表（已截断到 8 条） */
  suggestions: Suggestion[];
  /** 当前选中索引，-1 = 没选中 */
  selectedIndex: number;
  /** 菜单是否可见 */
  isVisible: boolean;
  /** 选中下一个 */
  selectNext: () => void;
  /** 选中上一个 */
  selectPrev: () => void;
  /**
   * 接受当前选中（菜单模式）或幽灵文本（ghost 模式）
   * @param wholeWord 是否接受整个词（vs 只接受到下一个分隔符）
   * @returns 补全后的完整输入文本，null = 没有可接受的
   */
  accept: (wholeWord?: boolean) => string | null;
  /** 关闭菜单和幽灵文本 */
  dismiss: () => void;
}

/** Unicode-aware 的文件路径 token 字符类 */
const PATH_CHAR_RE = /[\p{L}\p{N}\p{M}_\-./\\()[\]~:]/u;

/** 提取光标前的 token（决定补全类型） */
function extractToken(input: string, cursorOffset: number): { type: SuggestionType | null; query: string; start: number } {
  if (cursorOffset <= 0) return { type: null, query: '', start: 0 };

  // 检查 / 开头（命令模式，仅当光标在第一行行首）
  const beforeCursor = input.slice(0, cursorOffset);
  const lineStart = beforeCursor.lastIndexOf('\n') + 1;
  const linePrefix = beforeCursor.slice(lineStart);

  // / 命令：行首是 / 且只有一行
  if (lineStart === 0 && linePrefix.startsWith('/')) {
    return {
      type: 'command',
      query: linePrefix.slice(1),  // 去掉 /
      start: 1,  // 光标前要保留的字符数（/ 本身）
    };
  }

  // @ 文件：当前 token 以 @ 开头
  let i = linePrefix.length - 1;
  while (i >= 0 && PATH_CHAR_RE.test(linePrefix[i]!)) i--;
  // 检查 i+1 是否为 @
  if (i + 1 < linePrefix.length && linePrefix[i + 1] === '@') {
    return {
      type: 'file',
      query: linePrefix.slice(i + 2),  // 去掉 @
      start: i + 2 + lineStart,  // 在 input 中的起始位置
    };
  }

  // 历史匹配：普通文本（光标在行末时才触发）
  if (cursorOffset === input.length && input.trim().length > 0) {
    return {
      type: 'history',
      query: input,
      start: 0,
    };
  }

  return { type: null, query: '', start: 0 };
}

/** 命令补全：从 commands 注册表匹配 */
function suggestCommands(query: string): Suggestion[] {
  const all = listCommandNames();
  if (!query) {
    // 空查询：返回前 8 个常用命令
    return all.slice(0, 8).map((cmd) => ({
      id: `cmd-${cmd.name}`,
      type: 'command' as const,
      insertText: `/${cmd.name}`,
      displayText: `/${cmd.name}`,
      subtitle: cmd.desc,
      icon: '⚡',
      confidence: 0.5,
    }));
  }

  const q = query.toLowerCase();
  const scored: Array<{ cmd: typeof all[0]; score: number }> = [];
  for (const cmd of all) {
    let score = 0;
    if (cmd.name.startsWith(q)) score = 100;
    else if (cmd.name.includes(q)) score = 70;
    else if (cmd.aliases?.some((a) => a.startsWith(q))) score = 80;
    else if (cmd.aliases?.some((a) => a.includes(q))) score = 50;
    else continue;
    // 越短越优先（常用命令通常短）
    score -= cmd.name.length * 0.1;
    scored.push({ cmd, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ cmd, score }) => ({
      id: `cmd-${cmd.name}`,
      type: 'command' as const,
      insertText: `/${cmd.name}`,
      displayText: `/${cmd.name}`,
      subtitle: cmd.desc + (cmd.aliases?.length ? ` (${cmd.aliases.join(', ')})` : ''),
      icon: '⚡',
      confidence: Math.min(1, score / 100),
    }));
}

/** 文件补全：从工作区扫描 + 模糊匹配 */
async function suggestFilesAsync(query: string, cwd: string): Promise<Suggestion[]> {
  try {
    const items = await scanWorkspace(cwd);
    const matched = matchFiles(query, items, 8);
    return matched.map((item, idx) => {
      const insertText = `@${item.path}`;
      return {
        id: `file-${item.path}-${idx}`,
        type: 'file' as const,
        insertText,
        displayText: item.label,
        subtitle: item.dir,
        icon: item.isDirectory ? '📁' : '📄',
        // 前缀匹配置信度高
        confidence: item.label.toLowerCase().startsWith(query.toLowerCase()) ? 0.95 : 0.7,
      };
    });
  } catch {
    return [];
  }
}

/** 历史补全：从历史输入匹配子串 */
function suggestHistory(query: string, history: string[]): Suggestion[] {
  if (!query || !history.length) return [];
  const q = query.toLowerCase();
  const seen = new Set<string>();
  const results: Suggestion[] = [];

  // 从最近往前找
  for (let i = history.length - 1; i >= 0 && results.length < 8; i--) {
    const h = history[i]!;
    if (h === query) continue;  // 跳过完全相同
    if (seen.has(h)) continue;
    if (h.toLowerCase().includes(q)) {
      seen.add(h);
      results.push({
        id: `hist-${i}`,
        type: 'history',
        insertText: h,
        displayText: h.length > 50 ? h.slice(0, 50) + '…' : h,
        subtitle: undefined,
        icon: '🕘',
        // 前缀匹配 > 子串匹配
        confidence: h.toLowerCase().startsWith(q) ? 0.85 : 0.6,
      });
    }
  }
  return results;
}

export function useTypeahead({
  input,
  cursorOffset,
  history,
  cwd,
  enabled = true,
}: UseTypeaheadProps): UseTypeaheadResult {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [fileCache, setFileCache] = useState<Suggestion[]>([]);
  const dismissedRef = useRef(false);

  // 提取当前 token
  const token = useMemo(
    () => extractToken(input, cursorOffset),
    [input, cursorOffset],
  );

  // 同步补全（命令 + 历史）
  const syncSuggestions = useMemo<Suggestion[]>(() => {
    if (!enabled || dismissedRef.current) return [];
    if (token.type === 'command') return suggestCommands(token.query);
    if (token.type === 'history') return suggestHistory(token.query, history);
    return [];
  }, [enabled, token.type, token.query, history]);

  // 异步补全（文件）— 用 useEffect 避免阻塞渲染
  useEffect(() => {
    if (!enabled || token.type !== 'file') {
      setFileCache([]);
      return;
    }
    let cancelled = false;
    suggestFilesAsync(token.query, cwd).then((sugs) => {
      if (!cancelled) setFileCache(sugs);
    });
    return () => { cancelled = true; };
  }, [enabled, token.type, token.query, cwd]);

  // 合并所有建议
  const suggestions = useMemo<Suggestion[]>(() => {
    if (token.type === 'file') return fileCache;
    return syncSuggestions;
  }, [token.type, fileCache, syncSuggestions]);

  // 输入变化时重置选中 + 清除 dismissed
  useEffect(() => {
    setSelectedIndex(0);
    dismissedRef.current = false;
  }, [token.type, token.query]);

  // 幽灵文本：仅当单个高置信度建议且无歧义
  const ghostText = useMemo<string | null>(() => {
    if (!enabled || dismissedRef.current) return null;
    if (suggestions.length === 0) return null;
    // 只有第一个且置信度 ≥0.9 才显示幽灵文本
    const top = suggestions[0]!;
    if (top.confidence < 0.9) return null;
    if (suggestions.length > 1 && suggestions[1]!.confidence >= 0.85) return null;  // 有歧义

    // 幽灵文本 = 建议文本减去已输入部分
    const inputLower = input.toLowerCase();
    const insertLower = top.insertText.toLowerCase();
    if (insertLower.startsWith(inputLower) && insertLower.length > input.length) {
      return top.insertText.slice(input.length);
    }
    // / 命令模式：input 是 /xxx，建议是 /xxx，幽灵文本显示补全部分
    if (token.type === 'command' && input.startsWith('/') && top.insertText.startsWith('/')) {
      const inputCmd = input.slice(1);
      const suggestCmd = top.insertText.slice(1);
      if (suggestCmd.startsWith(inputCmd) && suggestCmd.length > inputCmd.length) {
        return suggestCmd.slice(inputCmd.length);
      }
    }
    return null;
  }, [enabled, suggestions, input, token.type]);

  const isVisible = suggestions.length > 0 && !dismissedRef.current;

  const selectNext = useCallback(() => {
    setSelectedIndex((i) => (suggestions.length === 0 ? 0 : (i + 1) % suggestions.length));
  }, [suggestions.length]);

  const selectPrev = useCallback(() => {
    setSelectedIndex((i) => (suggestions.length === 0 ? 0 : (i - 1 + suggestions.length) % suggestions.length));
  }, [suggestions.length]);

  const accept = useCallback((wholeWord = false): string | null => {
    // 优先菜单选中
    if (suggestions.length > 0 && selectedIndex >= 0 && selectedIndex < suggestions.length) {
      const sug = suggestions[selectedIndex]!;
      dismissedRef.current = true;
      // 命令/历史：替换整个 input
      if (sug.type === 'command' || sug.type === 'history') {
        return sug.insertText;
      }
      // 文件：替换光标前的 @token
      if (sug.type === 'file' && token.type === 'file') {
        return input.slice(0, token.start) + sug.insertText + input.slice(cursorOffset);
      }
    }
    // 退回幽灵文本
    if (ghostText) {
      dismissedRef.current = true;
      return input + ghostText;
    }
    return null;
  }, [suggestions, selectedIndex, ghostText, input, token, cursorOffset]);

  const dismiss = useCallback(() => {
    dismissedRef.current = true;
    setSelectedIndex(0);
  }, []);

  return {
    ghostText,
    suggestions,
    selectedIndex,
    isVisible,
    selectNext,
    selectPrev,
    accept,
    dismiss,
  };
}
