// ════════════════════════════════════════════════════════════
// primitives/Card.tsx — 卡片容器（简约高级设计，学习 opencode）
// ════════════════════════════════════════════════════════════
// 设计原则（参考 opencode + 苹果设计语言）：
//   1. 留白代替边框：用 marginTop 间距区分卡片，不用粗色块
//   2. 色彩语义化：左边 1 字符细条用 tone 色，区分卡片类型
//   3. active vs settled：active 用 tone 色 + 略亮，settled 用灰色细条
//   4. 极简：无装饰符号，无重复边框，内容为王
//   5. 条子间留空隙（marginTop=1）让视觉呼吸，长时间看不累
//
// 色彩语义（由 tone 控制）：
//   蓝 brand  → 用户消息 / AI 最终输出
//   黄 warn  → AI 流式中
//   绿 ok    → 工具调用
//   红 err   → 错误
//   灰 meta  → 系统/次要
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { FG, TONE } from '../theme/tokens.js';

export interface CardProps {
  /** 色彩语义 */
  tone?: string;
  /** 是否活跃（进行中）。active 用 tone 色，settled 用灰色 */
  active?: boolean;
  children: React.ReactNode;
}

export function Card({ tone, active = true, children }: CardProps): React.ReactElement {
  const color = active ? (tone ?? TONE.brand) : FG.faint;
  // 极简：1 字符细条 │，active 用 tone 色，settled 用灰色
  // 间距用 marginBottom=1（不用 marginTop）：
  //   - 中间 CardStream 容器是 justifyContent="flex-end" + overflow="hidden"
  //   - 卡片总高超出容器时，顶部老卡片要被裁掉
  //   - 如果用 marginTop，最顶部那张卡的 marginTop 不会被裁掉，
  //     顶部会留 1 行空白（用户感觉"有个东西拦着不让往上顶"）
  //   - 改用 marginBottom 后，间距跟着卡片走，能被 overflow 正确裁掉
  const prefix = '│';
  return (
    <Box flexDirection="row" paddingLeft={0} marginTop={0} marginBottom={1} flexShrink={0}>
      <Text color={color}>{prefix}</Text>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} marginLeft={1}>
        {children}
      </Box>
    </Box>
  );
}
