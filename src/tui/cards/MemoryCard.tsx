// ════════════════════════════════════════════════════════════
// cards/MemoryCard.tsx — 记忆文档卡片
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import type { MemoryCard as MemoryCardData } from '../state/cards.js';

export interface MemoryCardProps {
  card: MemoryCardData;
}

export function MemoryCard({ card }: MemoryCardProps): React.ReactElement {
  const meta: string[] = [];
  if (card.updatedAt) meta.push(new Date(card.updatedAt).toLocaleString());

  return (
    <Card tone={TONE.accent} active={false}>
      <CardHeader
        glyph={GLYPH.info}
        glyphColor={TONE.accent}
        title="MEMORY"
        titleColor={TONE.accent}
        meta={meta.map((m) => ({ text: m }))}
      />
      {card.projectGoal ? (
        <Box flexDirection="row" gap={1}>
          <Text color={FG.meta}>目标:</Text>
          <Text color={FG.body}>{card.projectGoal}</Text>
        </Box>
      ) : null}
      {card.techStack ? (
        <Box flexDirection="row" gap={1}>
          <Text color={FG.meta}>技术栈:</Text>
          <Text color={FG.body}>{card.techStack}</Text>
        </Box>
      ) : null}
      {card.preferences ? (
        <Box flexDirection="row" gap={1}>
          <Text color={FG.meta}>偏好:</Text>
          <Text color={FG.body}>{card.preferences}</Text>
        </Box>
      ) : null}
      {card.conventions?.length ? (
        <Box flexDirection="column">
          <Text color={FG.sub}>规范:</Text>
          {card.conventions.map((c, i) => (
            <Text key={i} color={FG.body}>  {GLYPH.bullet} {c}</Text>
          ))}
        </Box>
      ) : null}
      {card.userWarnings?.length ? (
        <Box flexDirection="column">
          <Text color={TONE.warn}>警告:</Text>
          {card.userWarnings.map((w, i) => (
            <Text key={i} color={FG.body}>  {GLYPH.warn} {w}</Text>
          ))}
        </Box>
      ) : null}
      {card.pastMistakes?.length ? (
        <Box flexDirection="column">
          <Text color={TONE.err}>教训:</Text>
          {card.pastMistakes.map((m, i) => (
            <Text key={i} color={FG.body}>  {GLYPH.err} {m}</Text>
          ))}
        </Box>
      ) : null}
    </Card>
  );
}
