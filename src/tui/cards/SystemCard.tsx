// ════════════════════════════════════════════════════════════
// cards/SystemCard.tsx — 系统消息卡片（统一对齐）
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';
import type { SystemCard as SystemCardData } from '../state/cards.js';

export interface SystemCardProps {
  card: SystemCardData;
  cols: number;
}

export function SystemCard({ card, cols }: SystemCardProps): React.ReactElement {
  const lineCells = Math.max(20, cols - 4);
  const lines = wrapText(card.text, lineCells);
  // 系统消息配色按 level：
  //   - 'info'（默认）: 中性灰 FG.sub
  //   - 'warn': 黄色（余额不足、警告）
  //   - 'error': 红色（错误、卡住）
  // 用户要求：只余额不足黄、错误红、其他正常颜色
  const color = card.level === 'error' ? TONE.err
    : card.level === 'warn' ? TONE.warn
    : FG.sub;
  return (
    <Card tone={color} active={false}>
      <CardHeader
        glyph={GLYPH.info}
        glyphColor={color}
        title="SYSTEM"
        titleColor={FG.sub}
      />
      {lines.map((line, i) => (
        <Text key={i} color={color} wrap="truncate">
          {line}
        </Text>
      ))}
    </Card>
  );
}
