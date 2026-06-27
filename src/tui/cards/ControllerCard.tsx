// ════════════════════════════════════════════════════════════
// cards/ControllerCard.tsx — 遥控器消息卡片（橙色 CONTROLLER 标签）
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';

export interface ControllerCardProps {
  text: string;
  cols: number;
}

export function ControllerCard({ text, cols }: ControllerCardProps): React.ReactElement {
  const ORANGE = '#FF8C00';
  const lineCells = Math.max(20, cols - 4);
  const allLines = wrapText(text, lineCells);
  const MAX_LINES = 10;
  const lines = allLines.length > MAX_LINES
    ? [...allLines.slice(0, MAX_LINES), `.. (${allLines.length - MAX_LINES} 行已省略)`]
    : allLines;
  return (
    <Card tone={ORANGE} active={false}>
      <CardHeader
        glyph={GLYPH.user}
        glyphColor={ORANGE}
        title="CONTROLLER"
        titleColor={ORANGE}
      />
      {lines.map((line, i) => (
        <Text key={i} color={FG.body}>{line}</Text>
      ))}
    </Card>
  );
}
