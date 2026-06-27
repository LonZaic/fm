// ════════════════════════════════════════════════════════════
// cards/UsageCard.tsx — Token 用量卡片
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { Pill } from '../primitives/Pill.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { formatNum, formatCost } from '../utils/wrap.js';
import type { UsageCard as UsageCardData } from '../state/cards.js';

export interface UsageCardProps {
  card: UsageCardData;
  cols: number;
}

export function UsageCard({ card, cols }: UsageCardProps): React.ReactElement {
  const cacheTotal = (card.cacheHitTokens ?? 0) + (card.cacheMissTokens ?? 0);
  const cacheHitRate = cacheTotal > 0 ? (card.cacheHitTokens ?? 0) / cacheTotal : 0;

  return (
    <Card tone={FG.meta} active={false}>
      <CardHeader
        glyph={GLYPH.bullet}
        glyphColor={FG.meta}
        title="USAGE"
        titleColor={FG.sub}
        right={
          <>
            <Pill text={`in ${formatNum(card.inputTokens)}`} color={FG.sub} />
            <Pill text={`out ${formatNum(card.outputTokens)}`} color={FG.sub} />
            {cacheTotal > 0 ? (
              <Pill
                text={`cache ${Math.round(cacheHitRate * 100)}%`}
                color={cacheHitRate > 0.5 ? TONE.ok : FG.meta}
              />
            ) : null}
            {card.costUsd !== undefined ? (
              <Pill text={formatCost(card.costUsd)} color={TONE.brand} />
            ) : null}
          </>
        }
      />
    </Card>
  );
}
