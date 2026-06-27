// ════════════════════════════════════════════════════════════
// cards/AdCard.tsx — TIP 提示卡片（用户空闲时推荐命令）
// ════════════════════════════════════════════════════════════
// 用户要求：TIP 不要显示成 SYSTEM，要显示成 TIP（淡蓝色块）
// 设计：
//   - 角色色块用淡蓝（TONE.accent / TONE.info）背景 + 反白文字 TIP
//   - 正文用淡蓝色，避免和 SYSTEM（灰色）/ WARN（黄色）混淆
//   - 底部小提示用最弱色，不抢眼
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';
import type { AdCard as AdCardData } from '../state/cards.js';

export interface AdCardProps {
  card: AdCardData;
  cols: number;
}

export function AdCard({ card, cols }: AdCardProps): React.ReactElement {
  const lineCells = Math.max(20, cols - 4);
  const lines = wrapText(card.text, lineCells);
  // 淡蓝色（TONE.accent / TONE.info 都偏淡蓝），与 SYSTEM 灰、WARN 黄区分
  const tipColor = TONE.accent;
  return (
    <Card tone={tipColor} active={false}>
      <CardHeader
        title="TIP"
        titleColor={tipColor}
      />
      {lines.map((line, i) => (
        <Text key={i} color={tipColor} wrap="truncate">
          {line}
        </Text>
      ))}
      {card.command ? (
        <Text color={FG.faint}>输入 /ad off 可关闭此提示 · 推荐命令 /{card.command}</Text>
      ) : null}
    </Card>
  );
}
