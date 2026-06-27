// ════════════════════════════════════════════════════════════
// cards/ErrorCard.tsx — 错误卡片
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';
import type { ErrorCard as ErrorCardData } from '../state/cards.js';

export interface ErrorCardProps {
  card: ErrorCardData;
  cols: number;
}

export function ErrorCard({ card, cols }: ErrorCardProps): React.ReactElement {
  const lineCells = Math.max(20, cols - 4);
  const lines = wrapText(card.message, lineCells);
  return (
    <Card tone={TONE.err} active={false}>
      <CardHeader
        glyph={GLYPH.err}
        glyphColor={TONE.err}
        title="ERROR"
        titleColor={TONE.err}
      />
      {lines.map((line, i) => (
        <Text key={i} color={TONE.err} wrap="truncate">
          {line}
        </Text>
      ))}
    </Card>
  );
}
