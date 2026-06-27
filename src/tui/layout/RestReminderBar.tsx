// ════════════════════════════════════════════════════════════
// layout/RestReminderBar.tsx — 休息提醒条（输入框下方）
// ────────────────────────────────────────────────────────────
// 触发: 凌晨(0-6点) 或 连续工作2小时（restReminder.ts 检测）
// 样式: 淡黄色字体 + 从左到右高光流动特效，排版整齐
// 关闭: 按 i 表示"我知道了"才关闭（白色提示）
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput, useStdout } from 'ink';
import React, { useState, useEffect } from 'react';
import { useStore } from '../state/store.js';
import { FG } from '../theme/tokens.js';

const YELLOW = '#e6c34a';       // 淡黄色（舒适不刺眼）
const YELLOW_BRIGHT = '#fff3a8'; // 高光段更亮
const HIGHLIGHT_WIDTH = 5;       // 高光段宽度
const ANIM_MS = 2400;            // 单次左→右扫过时长

/**
 * 渲染带高光流动的文字: 高亮段从左到右循环扫过
 */
function GlowText({ text }: { text: string }): React.ReactElement {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 50);
    return () => clearInterval(id);
  }, []);
  const len = text.length;
  const progress = (Date.now() % ANIM_MS) / ANIM_MS;  // 0..1
  const center = progress * (len + HIGHLIGHT_WIDTH * 2) - HIGHLIGHT_WIDTH;
  const chars: React.ReactElement[] = [];
  for (let i = 0; i < len; i++) {
    const dist = Math.abs(i - center);
    if (dist < HIGHLIGHT_WIDTH) {
      // 高光段: 越靠近中心越亮
      const bright = dist < HIGHLIGHT_WIDTH / 2;
      chars.push(<Text key={i} color={bright ? YELLOW_BRIGHT : YELLOW} bold>{text[i]}</Text>);
    } else {
      chars.push(<Text key={i} color={YELLOW}>{text[i]}</Text>);
    }
  }
  return <Box flexDirection="row">{chars}</Box>;
}

export function RestReminderBar(): React.ReactElement | null {
  const { state, dispatch } = useStore();
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;
  const message = state.restReminder;

  // 按 i 关闭（restReminder 显示时拦截）
  useInput((input) => {
    if (state.restReminder && (input === 'i' || input === 'I')) {
      dispatch({ type: 'setMeta', patch: { restReminder: null } as any });
    }
  });

  if (!message) return null;

  return (
    <Box flexShrink={0} flexDirection="column" paddingX={1}>
      <Text color={YELLOW}>{'─'.repeat(Math.max(0, cols - 2))}</Text>
      <Box flexDirection="row">
        <Text color={YELLOW}>  </Text>
        <GlowText text={message} />
      </Box>
      <Text color={FG.body}>  按 i 我知道了</Text>
    </Box>
  );
}
