// ════════════════════════════════════════════════════════════
// cards/ReasoningCard.tsx — 推理过程卡片（流式输出，完成后自动收起）
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React, { useEffect } from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { Pill } from '../primitives/Pill.js';
import { Spinner } from '../primitives/Spinner.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';
import { estimateTokens, formatTokens } from '../utils/tokens.js';
import type { ReasoningCard as ReasoningCardData } from '../state/cards.js';
import { useStore } from '../state/store.js';

export interface ReasoningCardProps {
  card: ReasoningCardData;
  cols: number;
}

export function ReasoningCard({ card, cols }: ReasoningCardProps): React.ReactElement {
  const { finishCard } = useStore();
  const lineCells = Math.max(20, cols - 4);

  // 流式结束后自动收起（延迟 300ms 让用户看到最后一行）
  useEffect(() => {
    if (!card.streaming || card.aborted) return;
    // 这里不主动结束，由外部 onStream 结束时调用 finishCard
  }, [card.streaming, card.aborted]);

  const lines = wrapText(card.text, lineCells);
  // 色块语义：AI 思考/汇报=中性主色（蓝），中断=红
  // 不再用黄色（用户要求：只余额不足黄、错误红、其他正常色）
  const headColor = card.aborted ? TONE.err : TONE.brand;
  const headLabel = card.streaming ? 'REASONING' : card.aborted ? 'REASONING (ABORTED)' : 'REASONED';
  // 实时 thinking token 计数（让用户知道 AI 在思考）
  const tokenCount = estimateTokens(card.text);

  // 收起状态：只显示头部 + 行数摘要
  if (!card.streaming && !card.aborted && card.collapsed) {
    const lineCount = lines.filter((l) => l.trim()).length;
    return (
      <Card tone={headColor} active={false}>
        <CardHeader
          glyph={GLYPH.reasoning}
          glyphColor={headColor}
          title={headLabel}
          titleColor={headColor}
          meta={[{ text: `${lineCount} 行`, color: FG.meta }, { text: `thinking:${formatTokens(tokenCount)}`, color: FG.meta }]}
        />
      </Card>
    );
  }

  // 流式 / 展开状态：显示内容，最多 12 行预览
  const MAX_PREVIEW = 12;
  const visible = lines.length > MAX_PREVIEW ? lines.slice(-MAX_PREVIEW) : lines;
  const hiddenCount = lines.length - visible.length;

  return (
    <Card tone={headColor} active={card.streaming}>
      <CardHeader
        glyph={GLYPH.reasoning}
        glyphColor={headColor}
        title={headLabel}
        titleColor={headColor}
        right={
          <>
            {card.streaming && !card.aborted ? <Spinner color={TONE.brand} /> : null}
            {card.streaming ? <Pill text={`thinking:${formatTokens(tokenCount)}`} color={FG.meta} /> : null}
            {card.streaming ? <Pill text={`${lines.length} 行`} color={FG.meta} /> : null}
          </>
        }
      />
      {hiddenCount > 0 ? <Text color={FG.meta}>… {hiddenCount} 行 …</Text> : null}
      {visible.map((line, i) => (
        <Text key={i} color={FG.sub} wrap="truncate">
          {line}
        </Text>
      ))}
    </Card>
  );
}
