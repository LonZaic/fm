// ════════════════════════════════════════════════════════════
// layout/FooterBar.tsx — 输入框下方区域（TIP + 安慰话）
// ════════════════════════════════════════════════════════════
// 用户需求：
//   - TIP 随机出现（不规律轮播），显示 6 秒后消失
//   - 安慰话出现时让位；安慰话用灰色（不用黄色）
//   - 固定 1 行高度
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useEffect, useState, useRef } from 'react';
import { useStore } from '../state/store.js';
import { FG, TONE } from '../theme/tokens.js';
import { ADS, type AdItem } from '../../services/adRotation.js';

const TIP_DISPLAY_MS = 6000;    // 单条 TIP 显示 6 秒
const TIP_MIN_GAP_MS = 25000;   // 两次 TIP 最小间隔 25 秒
const TIP_MAX_GAP_MS = 70000;   // 两次 TIP 最大间隔 70 秒（随机化）

function randomGap(): number {
  return TIP_MIN_GAP_MS + Math.floor(Math.random() * (TIP_MAX_GAP_MS - TIP_MIN_GAP_MS));
}

export function FooterBar(): React.ReactElement {
  const { state, dispatch } = useStore();

  // ── TIP 随机出现（不规律）──
  const [tip, setTip] = useState<AdItem | null>(null);
  const gapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const scheduleNext = () => {
      if (cancelled) return;
      const gap = randomGap();
      gapTimer.current = setTimeout(() => {
        if (cancelled) return;
        // 随机选一条 TIP
        const next = ADS[Math.floor(Math.random() * ADS.length)]!;
        setTip(next);
        // 6 秒后消失，再排下一次
        hideTimer.current = setTimeout(() => {
          if (cancelled) return;
          setTip(null);
          scheduleNext();
        }, TIP_DISPLAY_MS);
      }, gap);
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (gapTimer.current) clearTimeout(gapTimer.current);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  // ── 安慰话（休息提醒）按 i 关闭 ──
  const restMsg = state.restReminder;
  useInput((input) => {
    if (restMsg && (input === 'i' || input === 'I')) {
      dispatch({ type: 'setMeta', patch: { restReminder: null } as any });
    }
  });

  // 固定 1 行高度
  return (
    <Box flexShrink={0} flexDirection="column" minHeight={1} paddingX={1}>
      {restMsg ? (
        // ── 安慰话（灰色，单行）──
        <Text italic color={FG.faint}>{restMsg}  · 按 i 我知道了</Text>
      ) : tip ? (
        // ── TIP（淡蓝 italic，单行，6 秒后消失）──
        <Text italic color={TONE.accent}>{tip.line1}{tip.line2 ? `  ${tip.line2}` : ''}</Text>
      ) : (
        // ── 空行保持高度 ──
        <Text>{' '}</Text>
      )}
    </Box>
  );
}
