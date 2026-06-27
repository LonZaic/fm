// ════════════════════════════════════════════════════════════
// hooks/useAwaySummary.ts — 失焦 5 分钟后回来显示"你不在时发生了啥"
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useAwaySummary，简化版。
//
// 触发条件（全部满足）：
//   1. 终端失焦 ≥ 5 分钟（用 DECSET 1004 监听 focus/blur）
//   2. 期间 AI 有新输出（卡片数增加了）
//   3. 没有正在进行的 turn（isLoading=false，AI 已停）
//   4. 上次 user 消息后没有已生成的 away summary（避免重复）
//
// 失焦检测：终端需支持 DECSET 1004（Focus Tracking）。
// 不支持的终端 → 'unknown' 状态，hook no-op。
//
// 摘要内容：复用现有 SystemCard，格式：
//   "💤 你不在的 5m 23s 期间：
//    • AI 完成 3 轮对话
//    • 修改了 5 个文件
//    • 跑了 12 次工具调用
//    最新一条：xxx..."
// ════════════════════════════════════════════════════════════
import { useEffect, useRef } from 'react';
import type { Card } from '../tui/state/cards.js';

const AWAY_DELAY_MS = 5 * 60_000; // 5 分钟

interface UseAwaySummaryProps {
  cards: Card[];
  running: boolean;
  onSummary: (text: string) => void;
}

/**
 * 监听终端失焦，5 分钟后回来若有新内容则生成摘要。
 * @param cards      当前所有卡片（来自 store.state.cards）
 * @param running    AI 是否正在跑
 * @param onSummary  摘要回调（通常是 store.addSystemCard(text, 'info')）
 */
export function useAwaySummary({ cards, running, onSummary }: UseAwaySummaryProps): void {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimeRef = useRef<number | null>(null);
  const cardCountAtBlurRef = useRef<number>(0);
  const hadSummarySinceLastUserRef = useRef<boolean>(false);

  // refs 同步最新值（避免 effect 依赖频繁重建订阅）
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const runningRef = useRef(running);
  runningRef.current = running;
  const onSummaryRef = useRef(onSummary);
  onSummaryRef.current = onSummary;

  useEffect(() => {
    // ── 启用 DECSET 1004 焦点跟踪 ──
    // \x1b[?1004h 开启，\x1b[?1004l 关闭
    // 终端支持时：失焦发 \x1b[O，获焦发 \x1b[I
    process.stdout.write('\x1b[?1004h');

    const onData = (data: string | Buffer) => {
      const s = typeof data === 'string' ? data : data.toString('utf8');
      // 失焦
      if (s.includes('\x1b[O')) {
        blurTimeRef.current = Date.now();
        cardCountAtBlurRef.current = cardsRef.current.length;
        hadSummarySinceLastUserRef.current = false;

        // 启动 5 分钟定时器
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          // 5 分钟到了，但还要等用户回来才显示
          // 这里不做任何事，等 focus 事件触发时检查
        }, AWAY_DELAY_MS);
        return;
      }

      // 获焦
      if (s.includes('\x1b[I')) {
        const blurTime = blurTimeRef.current;
        if (blurTime === null) return; // 没失焦过，忽略

        const awayMs = Date.now() - blurTime;
        const cardsAddedWhileAway = cardsRef.current.length - cardCountAtBlurRef.current;

        // 清理定时器
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        blurTimeRef.current = null;

        // 条件检查：失焦≥5分钟 + 期间有新内容 + AI 已停 + 没生成过摘要
        if (
          awayMs < AWAY_DELAY_MS ||
          cardsAddedWhileAway <= 0 ||
          runningRef.current ||
          hadSummarySinceLastUserRef.current
        ) {
          return;
        }

        hadSummarySinceLastUserRef.current = true;

        // ── 生成摘要 ──
        const mins = Math.floor(awayMs / 60_000);
        const secs = Math.floor((awayMs % 60_000) / 1000);
        const awayStr = mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;

        // 统计期间新增的卡片
        const newCards = cardsRef.current.slice(cardCountAtBlurRef.current);
        let toolCount = 0;
        let fileCount = 0;
        let lastUserText = '';
        let lastAssistantText = '';

        for (const c of newCards) {
          if (c.kind === 'tool') toolCount++;
          if (c.kind === 'diff') fileCount++;
          if (c.kind === 'user') {
            lastUserText = (c as any).text ?? '';
            hadSummarySinceLastUserRef.current = false; // 新 user 消息，重置
          }
          if (c.kind === 'streaming' && (c as any).text) {
            lastAssistantText = (c as any).text;
          }
        }

        const lines: string[] = [`💤 你不在的 ${awayStr} 期间：`];
        lines.push(`• 新增 ${newCards.length} 张卡片（${toolCount} 次工具调用，${fileCount} 个文件改动）`);
        if (lastUserText) {
          lines.push(`• 最后一条用户消息：${lastUserText.slice(0, 60)}${lastUserText.length > 60 ? '…' : ''}`);
        }
        if (lastAssistantText) {
          lines.push(`• 最后一条 AI 回复：${lastAssistantText.slice(0, 80)}${lastAssistantText.length > 80 ? '…' : ''}`);
        }
        lines.push('');
        lines.push('（用 ↑/PageUp 滚动查看完整历史）');

        onSummaryRef.current(lines.join('\n'));
      }
    };

    process.stdin.on('data', onData);

    return () => {
      process.stdout.write('\x1b[?1004l');
      process.stdin.off('data', onData);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);
}
