// ════════════════════════════════════════════════════════════
// cards/UserCard.tsx — 用户消息卡片（统一对齐 + 视觉边界）
// ════════════════════════════════════════════════════════════
// 渲染层强化：用户消息用统一的 stripe + 内容列对齐，
// 内容区有清晰的视觉边界（保持原配色，仅强化整齐度）。
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';

export interface UserCardProps {
  text: string;
  cols: number;
}

export function UserCard({ text, cols }: UserCardProps): React.ReactElement {
  const lineCells = Math.max(20, cols - 4);
  const allLines = wrapText(text, lineCells);
  // 超过10行截断，多余部分用 .. 表示
  const MAX_LINES = 10;
  const lines = allLines.length > MAX_LINES
    ? [...allLines.slice(0, MAX_LINES), `.. (${allLines.length - MAX_LINES} 行已省略)`]
    : allLines;
  return (
    <Card tone={TONE.brand} active={false}>
      <CardHeader
        glyph={GLYPH.user}
        glyphColor={TONE.brand}
        title="YOU"
        titleColor={TONE.brand}
      />
      {lines.map((line, i) => (
        <Text key={i} color={FG.body} wrap="truncate">{line}</Text>
      ))}
    </Card>
  );
}
