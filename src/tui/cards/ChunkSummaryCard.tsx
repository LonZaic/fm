// ════════════════════════════════════════════════════════════
// cards/ChunkSummaryCard.tsx — 轮次总结卡片（墨绿色主题）
// ════════════════════════════════════════════════════════════
// 每轮 AI 完成后，显示本轮主要功能/逻辑/样式的总结
// 编号格式：1-1, 1-2（第1轮）, 2-1, 2-2（第2轮）
// 颜色：1-1 编号淡深绿，描述淡淡绿
// 提示用户：/chunk 1-1 把该项入库
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { CATEGORY_COLORS, CATEGORY_LABELS, type ChunkCategory } from '../../services/chunkStore.js';
import type { ChunkSummaryCard as ChunkSummaryCardData } from '../state/cards.js';

export interface ChunkSummaryCardProps {
  summary: ChunkSummaryCardData;
}

// 墨绿色系
const MINT_DARK = '#5fa888';   // 淡深绿（编号）
const MINT_LIGHT = '#7ec8a0';  // 淡淡绿（描述）
const MINT_FAINT = '#4a8f6e';  // 最淡绿（边框/装饰）

export function ChunkSummaryCard({ summary }: ChunkSummaryCardProps): React.ReactElement {
  const { round, items } = summary;

  return (
    <Card tone={MINT_FAINT}>
      <CardHeader
        glyph="◆"
        glyphColor={MINT_DARK}
        title={`Round ${round} 总结`}
        titleColor={MINT_DARK}
        meta={[{ text: `${items.length} 项`, color: MINT_DARK }]}
      />
      <Box flexDirection="column" gap={0}>
        {items.map((item) => (
          <Box key={item.id} flexDirection="row" gap={1}>
            {/* 编号：淡深绿 */}
            <Text color={MINT_DARK} bold>
              {item.id}
            </Text>
            <Text color={MINT_FAINT}>:</Text>
            {/* 名称+描述：淡淡绿 */}
            <Text color={MINT_LIGHT}>
              {item.name}
            </Text>
            {item.description && (
              <Text color={MINT_DARK} dimColor>
                {item.description.length > 30
                  ? item.description.slice(0, 30) + '…'
                  : item.description}
              </Text>
            )}
            {/* 分类标签 */}
            <Text color={CATEGORY_COLORS[item.category as ChunkCategory]} dimColor>
              [{CATEGORY_LABELS[item.category as ChunkCategory]}]
            </Text>
            {/* 已入库标记 */}
            {item.saved && <Text color="#56d364">✓</Text>}
          </Box>
        ))}
      </Box>
      {/* 提示行 */}
      <Box marginTop={1}>
        <Text color={MINT_DARK} dimColor>
          输入 /chunk {round}-1 入库 · /chunk list 查看库 · /chunk category 按分类浏览
        </Text>
      </Box>
    </Card>
  );
}
