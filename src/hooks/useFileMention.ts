// ════════════════════════════════════════════════════════════
// hooks/useFileMention.ts — @文件提及检测 + 补全
// ════════════════════════════════════════════════════════════
// 监听输入文本，检测 @ 触发文件补全
// 暴露：matches / selected / navigateUp / navigateDown / accept / cancel
// ════════════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from 'react';
import {
  suggestFiles,
  type FileSuggestionItem,
} from '../services/fileSuggestions.ts';

export interface FileMentionState {
  /** 是否处于 @ 补全模式 */
  active: boolean;
  /** @ 之后的查询字符串 */
  query: string;
  /** 匹配的文件列表 */
  matches: FileSuggestionItem[];
  /** 当前选中索引 */
  selected: number;
  /** 选中后插入到输入框的文本（path） */
  accept: () => string | null;
  /** 导航 */
  navigateUp: () => void;
  navigateDown: () => void;
  /** 取消补全（Esc 或失焦） */
  cancel: () => void;
}

/** 从输入文本检测 @ 触发点和查询字符串 */
function detectAtMention(text: string, cursorCol: number): { active: boolean; query: string } {
  // 取光标前的文本
  const before = text.slice(0, cursorCol);
  // 找最后一个未配对的 @
  const atIdx = before.lastIndexOf('@');
  if (atIdx === -1) return { active: false, query: '' };

  // @ 之后到光标之间的文本
  const query = before.slice(atIdx + 1);
  // 查询中不能有空格（空格表示已结束输入）
  if (/\s/.test(query)) return { active: false, query: '' };

  return { active: true, query };
}

export function useFileMention(
  currentText: string,
  cursorCol: number,
  rootDir: string,
): FileMentionState {
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<FileSuggestionItem[]>([]);
  const [selected, setSelected] = useState(0);

  // 检测 @ 触发
  useEffect(() => {
    const { active: a, query: q } = detectAtMention(currentText, cursorCol);
    setActive(a);
    setQuery(q);
    if (a) {
      setSelected(0);
    } else {
      setMatches([]);
    }
  }, [currentText, cursorCol]);

  // 查询变化时异步获取匹配
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void suggestFiles(rootDir, query, 20).then((items) => {
      if (cancelled) return;
      setMatches(items);
      setSelected(0);
    });
    return () => {
      cancelled = true;
    };
  }, [active, query, rootDir]);

  const navigateUp = useCallback(() => {
    setSelected((s) => Math.max(0, s - 1));
  }, []);

  const navigateDown = useCallback(() => {
    setSelected((s) => Math.min(matches.length - 1, s + 1));
  }, [matches.length]);

  const accept = useCallback((): string | null => {
    if (!active || matches.length === 0) return null;
    const item = matches[Math.min(selected, matches.length - 1)];
    if (!item) return null;
    setActive(false);
    return item.path;
  }, [active, matches, selected]);

  const cancel = useCallback(() => {
    setActive(false);
    setMatches([]);
  }, []);

  return {
    active,
    query,
    matches,
    selected,
    accept,
    navigateUp,
    navigateDown,
    cancel,
  };
}
