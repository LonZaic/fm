// ════════════════════════════════════════════════════════════
// layout/GlowOverlay.tsx — 命令触发的高光穿越动画
// ════════════════════════════════════════════════════════════
// 用户需求（替换原蓝光边框 + 爱心喷发）：
//   - /loopcheck → 红色高光穿越字体，循环 3 次
//   - /plus      → 蓝色高光穿越字体，循环 3 次
//
// "高光穿越字体"实现：
//   把目标文字（如 "/loopcheck"）渲染成一行，
//   一个高亮色（红/蓝）的高亮段从左到右扫过文字，
//   高亮段经过的字符变成高亮色 + 加粗，扫过后恢复普通色。
//   循环 3 次后消失。
//
// 触发：store 里 loopcheckGlowUntil / plusGlowUntil 设置时间戳，
//        组件根据时间戳计算动画进度。
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React, { useEffect, useState } from 'react';
import { TONE, FG } from '../theme/tokens.js';
import { useStore } from '../state/store.js';

// 动画配置
const ANIM_DURATION_MS = 1500;  // 单次穿越时长
const LOOPS = 3;                // 循环 3 次
const TOTAL_DURATION = ANIM_DURATION_MS * LOOPS;
const HIGHLIGHT_WIDTH = 4;      // 高亮段宽度（字符数）

interface SweepConfig {
  text: string;          // 要显示的文字
  color: string;         // 高亮色
  glowUntil: number;     // 动画结束时间戳
}

/** 计算当前帧的高亮穿越渲染 */
function renderSweep(text: string, color: string, progress: number): React.ReactElement {
  // progress: 0..1（单次穿越进度，循环时取模）
  const len = text.length;
  // 高亮段中心位置（从 -HIGHLIGHT_WIDTH 到 len）
  const center = progress * (len + HIGHLIGHT_WIDTH * 2) - HIGHLIGHT_WIDTH;

  // 逐字符渲染：判断每个字符是否在高亮段内
  const chars: React.ReactElement[] = [];
  for (let i = 0; i < len; i++) {
    const dist = Math.abs(i - center);
    if (dist < HIGHLIGHT_WIDTH) {
      // 在高亮段内：高亮色 + 加粗
      // 边缘渐隐：距离越近中心越亮
      const inHighlight = dist < HIGHLIGHT_WIDTH;
      chars.push(
        <Text key={i} color={color} bold={inHighlight}>
          {text[i]}
        </Text>
      );
    } else {
      // 普通色
      chars.push(
        <Text key={i} color={FG.meta}>
          {text[i]}
        </Text>
      );
    }
  }

  return <Box flexDirection="row">{chars}</Box>;
}

/** 单个穿越动画组件 */
function SweepAnim({ config, onDone }: { config: SweepConfig; onDone: () => void }): React.ReactElement {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= config.glowUntil) {
        clearInterval(timer);
        onDone();
      }
    }, 50);  // 50ms 刷新一次（约 20fps，足够流畅）
    return () => clearInterval(timer);
  }, [config.glowUntil, onDone]);

  const elapsed = TOTAL_DURATION - (config.glowUntil - now);
  if (elapsed < 0) return <></>;

  // 当前是第几次循环（0..LOOPS-1）
  const loopIndex = Math.floor(elapsed / ANIM_DURATION_MS);
  // 当前循环内的进度（0..1）
  const loopProgress = (elapsed % ANIM_DURATION_MS) / ANIM_DURATION_MS;

  return (
    <Box flexDirection="column" flexShrink={0} paddingLeft={2}>
      <Box flexDirection="row">
        <Text color={FG.faint}>{'  '}</Text>
        {renderSweep(config.text, config.color, loopProgress)}
        <Text color={FG.faint}>  [{loopIndex + 1}/{LOOPS}]</Text>
      </Box>
    </Box>
  );
}

/**
 * 高光穿越动画覆盖层
 * 挂在输入框上方，根据 store 的 plusGlowUntil / loopcheckGlowUntil 决定显示哪个
 */
export function GlowOverlay(): React.ReactElement | null {
  const { state, dispatch } = useStore();
  const now = Date.now();

  const plusActive = state.plusGlowUntil > now;
  const loopcheckActive = state.loopcheckGlowUntil > now;

  const clearPlus = () => dispatch({ type: 'setMeta', patch: { plusGlowUntil: 0 } as any });
  const clearLoopcheck = () => dispatch({ type: 'setMeta', patch: { loopcheckGlowUntil: 0 } as any });

  // /loopcheck 优先显示（红色高光穿越）
  if (loopcheckActive) {
    return (
      <SweepAnim
        config={{
          text: '/loopcheck  检查中',
          color: TONE.err,   // 红色
          glowUntil: state.loopcheckGlowUntil,
        }}
        onDone={clearLoopcheck}
      />
    );
  }

  // /plus 蓝色高光穿越
  if (plusActive) {
    return (
      <SweepAnim
        config={{
          text: '/plus  增强模式已激活',
          color: TONE.brand,  // 蓝色
          glowUntil: state.plusGlowUntil,
        }}
        onDone={clearPlus}
      />
    );
  }

  return null;
}
