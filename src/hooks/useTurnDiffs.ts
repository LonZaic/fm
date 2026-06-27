// ════════════════════════════════════════════════════════════
// hooks/useTurnDiffs.ts — 每轮 diff 缓存
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useTurnDiffs，适配 fm-cli 架构。
//
// 数据源：复用现有 file-history.ts 的 listSnapshots()
//         + DiffCard 的 additions/deletions 统计
//
// 用途：
//   1. 状态栏显示"本轮 +12 -5 行 · 3 个文件"
//   2. /timeline 选择某轮时显示该轮 diff 摘要
//   3. AI 回答完一句话即可看到改动量，无需 /map
//
// 设计：
//   - 派生数据，从 cards 派生，不维护独立 state
//   - 用 useMemo 缓存，cards 不变就不重算
//   - 当前轮 = 最后一张 user card 之后的 diff 卡片
//   - 累计 = 全部 diff 卡片
// ════════════════════════════════════════════════════════════
import { useMemo } from 'react';
import type { Card } from '../tui/state/cards.js';

export interface TurnFileDiff {
  filePath: string;
  additions: number;
  deletions: number;
}

export interface TurnDiff {
  /** 本轮涉及的文件改动 */
  files: TurnFileDiff[];
  /** 统计 */
  stats: {
    filesChanged: number;
    linesAdded: number;
    linesRemoved: number;
  };
}

/** 空对象，避免每次返回新引用导致重渲染 */
const EMPTY_TURN_DIFF: TurnDiff = {
  files: [],
  stats: { filesChanged: 0, linesAdded: 0, linesRemoved: 0 },
};

/**
 * 从卡片流派生当前轮的 diff 信息。
 * @param cards 当前所有卡片
 * @returns 当前轮（最后一张 user card 之后）的 diff 摘要
 */
export function useTurnDiffs(cards: Card[]): TurnDiff {
  return useMemo(() => {
    // 找最后一张 user card 的位置
    let lastUserIdx = -1;
    for (let i = cards.length - 1; i >= 0; i--) {
      if (cards[i]!.kind === 'user') {
        lastUserIdx = i;
        break;
      }
    }

    // 没有用户消息 → 空
    if (lastUserIdx === -1) return EMPTY_TURN_DIFF;

    // 收集本轮的 diff 卡片
    const files: TurnFileDiff[] = [];
    let linesAdded = 0;
    let linesRemoved = 0;

    for (let i = lastUserIdx + 1; i < cards.length; i++) {
      const card = cards[i]!;
      if (card.kind !== 'diff') continue;
      const diff = card as any;
      const fp: string = diff.filePath ?? '';
      const add: number = diff.additions ?? 0;
      const del: number = diff.deletions ?? 0;
      if (!fp) continue;

      // 同文件多次改动合并
      const existing = files.find((f) => f.filePath === fp);
      if (existing) {
        existing.additions += add;
        existing.deletions += del;
      } else {
        files.push({ filePath: fp, additions: add, deletions: del });
      }
      linesAdded += add;
      linesRemoved += del;
    }

    if (files.length === 0) return EMPTY_TURN_DIFF;

    return {
      files,
      stats: {
        filesChanged: files.length,
        linesAdded,
        linesRemoved,
      },
    };
  }, [cards]);
}

/**
 * 派生会话累计 diff（所有 diff 卡片汇总）。
 * 用于状态栏显示"本次会话累计 +120 -45 行"。
 */
export function useSessionDiffs(cards: Card[]): TurnDiff {
  return useMemo(() => {
    const files = new Map<string, TurnFileDiff>();
    let linesAdded = 0;
    let linesRemoved = 0;

    for (const card of cards) {
      if (card.kind !== 'diff') continue;
      const diff = card as any;
      const fp: string = diff.filePath ?? '';
      const add: number = diff.additions ?? 0;
      const del: number = diff.deletions ?? 0;
      if (!fp) continue;

      const existing = files.get(fp);
      if (existing) {
        existing.additions += add;
        existing.deletions += del;
      } else {
        files.set(fp, { filePath: fp, additions: add, deletions: del });
      }
      linesAdded += add;
      linesRemoved += del;
    }

    if (files.size === 0) return EMPTY_TURN_DIFF;

    return {
      files: Array.from(files.values()),
      stats: {
        filesChanged: files.size,
        linesAdded,
        linesRemoved,
      },
    };
  }, [cards]);
}

/**
 * 格式化 diff 摘要为短字符串，状态栏用。
 * 例如："+12 -5 · 3 files" 或 "+12 -5"（单文件）
 */
export function formatTurnDiffSummary(diff: TurnDiff): string {
  const { linesAdded, linesRemoved, filesChanged } = diff.stats;
  if (filesChanged === 0) return '';
  const parts: string[] = [];
  if (linesAdded > 0) parts.push(`+${linesAdded}`);
  if (linesRemoved > 0) parts.push(`-${linesRemoved}`);
  if (parts.length === 0) return `${filesChanged} files`;
  return filesChanged > 1 ? `${parts.join(' ')} · ${filesChanged} files` : parts.join(' ');
}
