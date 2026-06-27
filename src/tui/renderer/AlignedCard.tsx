// ════════════════════════════════════════════════════════════
// renderer/AlignedCard.tsx — 对齐卡片容器（渲染层基础组件）
// ════════════════════════════════════════════════════════════
// 替代原 primitives/Card.tsx 的对齐逻辑，确保所有卡片：
//   1. 左边 stripe 列对齐（active=stripe / settled=空格）
//   2. 内容列宽度统一（flexGrow=1）
//   3. 卡片间距统一（marginTop=1）
//
// 这是渲染层的核心对齐保证：所有卡片共用同一个对齐规则，
// 中间区域因此整齐。
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { GLYPH, TONE } from '../theme/tokens.js';

export interface AlignedCardProps {
  /** 强调色 */
  tone?: string;
  /** 是否活跃（活跃显示 stripe，否则空格对齐） */
  active?: boolean;
  /** 子节点 */
  children: React.ReactNode;
}

export function AlignedCard({ tone, active = true, children }: AlignedCardProps): React.ReactElement {
  const prefix = active ? GLYPH.stripe : ' ';
  const prefixColor = tone ?? TONE.brand;
  return (
    <Box
      flexDirection="row"
      paddingLeft={0}
      paddingRight={0}
      marginTop={1}
      marginBottom={0}
      flexShrink={0}
    >
      {/* stripe 列：固定 1 字符宽，所有卡片对齐基准 */}
      <Text color={prefixColor}>{prefix}</Text>
      {/* 内容列：统一缩进 1，撑满剩余宽度 */}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} paddingLeft={1}>
        {children}
      </Box>
    </Box>
  );
}
