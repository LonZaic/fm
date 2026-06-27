// ════════════════════════════════════════════════════════════
// cards/DudeCard.tsx — /dude 并行子 agent 卡片
// ════════════════════════════════════════════════════════════
// 显示所有 buddy 的实时状态：
//   ▸ 报告-引言        [working] 写产品报告引言
//   ✓ 报告-第二部分    [done]    写产品报告第二部分
//   ✗ 报告-第三部分    [error]   失败：API 超时
//
// 完成的 buddy 折叠显示结果（可展开）
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React, { useState } from 'react';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import type { DudeCard as DudeCardT } from '../state/cards.js';

export interface DudeCardProps {
  card: DudeCardT;
}

const STATUS_META: Record<string, { glyph: string; color: string; label: string }> = {
  working:  { glyph: '▸', color: TONE.brand,  label: '工作中' },
  done:     { glyph: '✓', color: TONE.ok,     label: '完成' },
  error:    { glyph: '✗', color: TONE.warn,   label: '失败' },
  idle:     { glyph: '○', color: FG.faint,    label: '空闲' },
};

export function DudeCard({ card }: DudeCardProps): React.ReactElement {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggle = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const workingCount = card.buddies.filter(b => b.status === 'working').length;
  const doneCount = card.buddies.filter(b => b.status === 'done').length;
  const errorCount = card.buddies.filter(b => b.status === 'error').length;

  const isActive = card.status === 'active' && workingCount > 0;

  return (
    <Card tone={isActive ? TONE.brand : TONE.accent} active={isActive}>
      <CardHeader
        glyph={GLYPH.info}
        glyphColor={isActive ? TONE.brand : TONE.accent}
        title="DUDE"
        titleColor={isActive ? TONE.brand : TONE.accent}
        meta={[
          { text: `${card.buddies.length} 个伙伴` },
          { text: workingCount > 0 ? `${workingCount} 工作中` : `${doneCount} 完成` },
          ...(errorCount > 0 ? [{ text: `${errorCount} 失败`, color: TONE.warn }] : []),
        ]}
      />

      <Box flexDirection="column" marginTop={0}>
        {card.buddies.map((b) => {
          const meta = STATUS_META[b.status] ?? STATUS_META.idle;
          const isExpanded = expanded.has(b.name);
          const hasResult = b.result && b.result.length > 0;
          return (
            <Box key={b.name} flexDirection="column">
              <Box flexDirection="row" gap={1}>
                <Text color={meta.color}>{meta.glyph}</Text>
                <Text color={b.status === 'done' ? TONE.ok : FG.body} bold={b.status === 'working'}>
                  {b.name}
                </Text>
                <Text color={meta.color}>[{meta.label}]</Text>
                <Text color={FG.faint} wrap="truncate">
                  {b.task.length > 50 ? b.task.slice(0, 50) + '…' : b.task}
                </Text>
                {hasResult && b.status !== 'working' ? (
                  <Text color={FG.faint}>
                    {isExpanded ? ' [收起]' : ' [展开]'}
                  </Text>
                ) : null}
              </Box>
              {hasResult && isExpanded && b.status !== 'working' ? (
                <Box marginLeft={2} marginTop={0}>
                  <Text color={b.status === 'error' ? TONE.warn : FG.body}>
                    {b.result!.slice(0, 500)}
                    {b.result!.length > 500 ? '\n…（截断，共 ' + b.result!.length + ' 字）' : ''}
                  </Text>
                </Box>
              ) : null}
            </Box>
          );
        })}
      </Box>

      {card.status === 'active' && workingCount > 0 ? (
        <Box marginTop={1}>
          <Text color={FG.faint}>
            子伙伴并行工作中 · 继续发消息可调整 · /dude off 结束
          </Text>
        </Box>
      ) : null}
    </Card>
  );
}
