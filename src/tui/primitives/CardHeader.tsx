// ════════════════════════════════════════════════════════════
// primitives/CardHeader.tsx — 卡片头部（角色色块 + 标题 + 元数据 + 右侧元素）
// ════════════════════════════════════════════════════════════
// 设计：用纯色小色块包裹角色名（ASSISTANT / SYSTEM / USER / ...）
//   不再用 ◆ / i 这种几何符号前缀，直接 ` ROLE ` 形式的色块更直观
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { FG, GLYPH, SURFACE } from '../theme/tokens.js';

export interface MetaItem {
  text: string;
  color?: string;
}

export interface CardHeaderProps {
  /** 旧字段保留兼容（不再渲染） */
  glyph?: string;
  glyphColor?: string;
  title: string;
  titleColor?: string;
  /** 角色色块的背景色（默认用 titleColor 做背景，文字反白） */
  badgeBg?: string;
  /** 角色色块的前景色（默认用 surface bg，让色块"实心"可读） */
  badgeFg?: string;
  /** 是否显示色块（默认 true；false 时回退到普通标题文本） */
  showBadge?: boolean;
  subtitle?: string;
  meta?: MetaItem[];
  right?: React.ReactNode;
}

export function CardHeader({
  glyph,
  glyphColor,
  title,
  titleColor,
  badgeBg,
  badgeFg,
  showBadge = true,
  subtitle,
  meta = [],
  right,
}: CardHeaderProps): React.ReactElement {
  const visibleMeta = meta.filter((m) => m.text);
  const bg = badgeBg ?? titleColor ?? FG.sub;
  // 反白：背景深时用近白文字，背景浅时用深色文字
  const fg = badgeFg ?? '#0b1020';
  return (
    <Box flexDirection="row" gap={1} flexShrink={0}>
      {showBadge ? (
        // 纯色小色块：` ROLE `，背景 = titleColor，文字反白
        <Text backgroundColor={bg} color={fg} bold>
          {` ${title} `}
        </Text>
      ) : (
        <Text bold color={titleColor ?? FG.strong}>
          {title}
        </Text>
      )}
      {subtitle ? <Text color={FG.body}>{subtitle}</Text> : null}
      {visibleMeta.map((item, i) => (
        <React.Fragment key={`m-${i}`}>
          <Text color={FG.meta}>{GLYPH.bullet}</Text>
          <Text color={item.color ?? FG.sub}>{item.text}</Text>
        </React.Fragment>
      ))}
      {right ? (
        <Box flexGrow={1} justifyContent="flex-end">
          {right}
        </Box>
      ) : null}
    </Box>
  );
}
