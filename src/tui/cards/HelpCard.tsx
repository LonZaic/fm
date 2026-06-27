// ════════════════════════════════════════════════════════════
// cards/HelpCard.tsx — 帮助卡片
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import type { HelpCard as HelpCardData } from '../state/cards.js';

export interface HelpCardProps {
  card: HelpCardData;
}

export function HelpCard({ card }: HelpCardProps): React.ReactElement {
  return (
    <Card tone={TONE.brand} active={false}>
      <CardHeader
        glyph={GLYPH.info}
        glyphColor={TONE.brand}
        title="HELP"
        titleColor={TONE.brand}
        meta={[{ text: `${card.entries.length} 个命令` }]}
      />
      {card.entries.map((e) => (
        <Box key={e.name} flexDirection="row" gap={1}>
          <Text color={TONE.brand}>/{e.name}</Text>
          {e.aliases?.length ? <Text color={FG.meta}> ({e.aliases.join(', ')})</Text> : null}
          <Text color={FG.meta}> {GLYPH.bullet}</Text>
          <Text color={FG.body}> {e.desc}</Text>
        </Box>
      ))}
      <Text color={FG.faint}>  提示: 直接输入消息即可与 AI 对话</Text>
    </Card>
  );
}
