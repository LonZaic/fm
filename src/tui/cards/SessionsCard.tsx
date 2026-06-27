// ════════════════════════════════════════════════════════════
// cards/SessionsCard.tsx — 会话列表卡片
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import type { SessionsCard as SessionsCardData } from '../state/cards.js';

export interface SessionsCardProps {
  card: SessionsCardData;
}

export function SessionsCard({ card }: SessionsCardProps): React.ReactElement {
  return (
    <Card tone={TONE.accent} active={false}>
      <CardHeader
        glyph={GLYPH.info}
        glyphColor={TONE.accent}
        title="SESSIONS"
        titleColor={TONE.accent}
        meta={[{ text: `${card.sessions.length} 个` }]}
      />
      {card.sessions.length === 0 ? (
        <Text color={FG.meta}>暂无保存的会话</Text>
      ) : (
        card.sessions.map((s) => (
          <Box key={s.id} flexDirection="row" gap={1}>
            <Text color={s.isCurrent ? TONE.brand : FG.meta}>
              {s.isCurrent ? GLYPH.chevronRight : ' '}
            </Text>
            <Text color={TONE.brand}>{s.id.slice(0, 8)}</Text>
            <Text color={FG.meta}>{GLYPH.bullet}</Text>
            <Text color={FG.body}>{s.name}</Text>
            <Text color={FG.faint}> {new Date(s.updatedAt).toLocaleString()}</Text>
            {s.isCurrent ? <Text color={TONE.brand}> (当前)</Text> : null}
          </Box>
        ))
      )}
      <Text color={FG.faint}>  用法: /sessions load &lt;id&gt; | /sessions delete &lt;id&gt;</Text>
    </Card>
  );
}
