// ════════════════════════════════════════════════════════════
// cards/BtwCard.tsx — BTW 卡片（子 agent 查资料结果）
// 默认折叠，流式时展开，完成后自动收起
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';
import type { BtwCard as BtwCardData } from '../state/cards.js';

export interface BtwCardProps {
  card: BtwCardData;
  cols: number;
}

export function BtwCard({ card, cols }: BtwCardProps): React.ReactElement {
  const lineCells = Math.max(20, cols - 6);
  const answerLines = card.answer ? wrapText(card.answer, lineCells) : [];
  const lineCount = answerLines.length;

  return (
    <Card tone={TONE.accent} active={!card.collapsed}>
      <CardHeader
        glyph={GLYPH.info}
        glyphColor={TONE.accent}
        title="BTW"
        titleColor={TONE.accent}
        subtitle={card.streaming ? '查资料中' : undefined}
        meta={
          card.collapsed
            ? [{ text: `${GLYPH.chevronRight} ${lineCount} 行`, color: FG.meta }]
            : card.streaming
            ? [{ text: 'streaming', color: TONE.warn }]
            : [{ text: `${lineCount} 行`, color: FG.meta }]
        }
      />
      {!card.collapsed ? (
        <Box flexDirection="column">
          <Text color={FG.sub}>查询: {card.query}</Text>
          {card.streaming && !card.answer ? (
            <Text color={FG.meta}>  {GLYPH.ellipsis} 子 agent 正在查 {GLYPH.ellipsis}</Text>
          ) : (
            answerLines.map((line, i) => (
              <Text key={i} color={FG.body}>{line}</Text>
            ))
          )}
        </Box>
      ) : null}
    </Card>
  );
}
