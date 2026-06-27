// ════════════════════════════════════════════════════════════
// cards/PermissionCard.tsx — 交互式权限卡片（竖版）
// ════════════════════════════════════════════════════════════
// 用户需求：
//   1. 竖版排列：允许 / 永久允许 / 拒绝（三选一，竖着排）
//   2. ↑↓ 键选择，Enter 确认
//   3. 上面用大白话告诉用户"这个操作是干嘛的"
//      （不是工具名+参数，而是人话描述）
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useState } from 'react';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import type { PermissionCard as PermissionCardT } from '../state/cards.js';
import { useLang, t, tr } from '../../i18n/index.js';

export interface PermissionCardProps {
  card: PermissionCardT;
  onAllow: () => void;
  onDeny: () => void;
  onAlwaysAllow: () => void;
}

/** 把工具调用翻译成大白话（i18n 化）*/
function explainTool(toolName: string, summary: string): string {
  // i18n key 模式：perm.tool.<name>，无则回退到 perm.tool.default
  const toolKey = `perm.tool.${toolName}`;
  let base = tr(toolKey);
  if (base === toolKey) {
    base = t('perm.tool.default', { name: toolName });
  }
  return `${base}${t('perm.tool.summary_suffix', { summary })}`;
}

const OPTIONS = [
  { key: 'allow' as const, labelKey: 'perm.allow' as const, descKey: 'perm.allow_desc' as const, color: TONE.ok, glyph: '✓' },
  { key: 'always' as const, labelKey: 'perm.always' as const, descKey: 'perm.always_desc' as const, color: TONE.brand, glyph: '∞' },
  { key: 'deny' as const, labelKey: 'perm.deny' as const, descKey: 'perm.deny_desc' as const, color: TONE.warn, glyph: '✗' },
];

export function PermissionCard({ card, onAllow, onDeny, onAlwaysAllow }: PermissionCardProps): React.ReactElement {
  const [selected, setSelected] = useState(0);  // 0=允许, 1=永久允许, 2=拒绝
  useLang();  // 订阅语言变化

  useInput((input, key) => {
    if (card.status !== 'pending') return;
    if (key.upArrow) {
      setSelected((s) => (s - 1 + OPTIONS.length) % OPTIONS.length);
      return;
    }
    if (key.downArrow) {
      setSelected((s) => (s + 1) % OPTIONS.length);
      return;
    }
    if (key.return) {
      const opt = OPTIONS[selected]!;
      if (opt.key === 'allow') onAllow();
      else if (opt.key === 'always') onAlwaysAllow();
      else onDeny();
      return;
    }
    // 快捷键：y/n/a 也能用
    if (input === 'y' || input === 'Y') onAllow();
    else if (input === 'n' || input === 'N') onDeny();
    else if (input === 'a' || input === 'A') onAlwaysAllow();
  });

  const statusColor =
    card.status === 'allowed' ? TONE.ok :
    card.status === 'denied' ? TONE.warn :
    card.status === 'always' ? TONE.brand :
    TONE.warn;

  const statusText =
    card.status === 'allowed' ? t('perm.allowed') :
    card.status === 'denied' ? t('perm.denied') :
    card.status === 'always' ? t('perm.always_done') :
    t('perm.waiting');

  // 大白话解释
  const plainExplanation = explainTool(card.toolName, card.summary);

  return (
    <Card tone={TONE.warn} active={card.status === 'pending'}>
      <CardHeader
        glyph={GLYPH.warn}
        glyphColor={TONE.warn}
        title={t('perm.title')}
        titleColor={TONE.warn}
        subtitle={card.toolName}
        meta={[{ text: statusText, color: statusColor }]}
      />
      {/* 大白话解释：告诉用户这个操作是干嘛的 */}
      <Box flexDirection="column" gap={0}>
        <Text color={FG.body}>{plainExplanation}</Text>
      </Box>
      {card.status === 'pending' ? (
        <Box flexDirection="column" gap={0}>
          {OPTIONS.map((opt, i) => {
            const isSelected = i === selected;
            return (
              <Box key={opt.key} flexDirection="row" gap={1}>
                <Text color={isSelected ? opt.color : FG.faint}>
                  {isSelected ? '▸' : ' '}
                </Text>
                <Text color={opt.color}>{opt.glyph}</Text>
                <Text color={isSelected ? opt.color : FG.body} bold={isSelected}>
                  {t(opt.labelKey)}
                </Text>
                <Text color={FG.faint}>— {t(opt.descKey)}</Text>
              </Box>
            );
          })}
          <Text color={FG.faint}>{t('perm.hint')}</Text>
        </Box>
      ) : null}
    </Card>
  );
}
