// ════════════════════════════════════════════════════════════
// primitives/Pill.tsx — 标签组件（背景色块 + 文字）
// ════════════════════════════════════════════════════════════
import { Text } from 'ink';
import React from 'react';
import { SURFACE } from '../theme/tokens.js';

export interface PillProps {
  text: string;
  color?: string;
  bg?: string;
  bold?: boolean;
  /** 字符间距（默认 0，紧凑显示；>0 时在字符间插入空格） */
  letterSpacing?: number;
}

/** 标签：` text ` 形式，带背景色
 *  默认 letterSpacing=0，紧凑显示，避免 `in 15.2k` 变成 `i n  1 5 . 2 k` */
export function Pill({ text, color, bg, bold, letterSpacing = 0 }: PillProps): React.ReactElement {
  // 把每个字符之间插入空格（首尾不重复加）
  const spaced = letterSpacing > 0
    ? text.split('').join(' '.repeat(letterSpacing))
    : text;
  return (
    <Text backgroundColor={bg ?? SURFACE.pillBg} color={color} bold={bold}>
      {` ${spaced} `}
    </Text>
  );
}
