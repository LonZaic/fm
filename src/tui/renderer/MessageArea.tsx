// ════════════════════════════════════════════════════════════
// renderer/MessageArea.tsx — 中间消息区容器（学习 opencode scrollbox）
// ════════════════════════════════════════════════════════════
// 职责：
//   1. 占满中间空间（flexGrow=1），输入框永远在底部
//   2. 活跃卡片靠底，随着输出增长把上方 Static 历史往上推
//   3. 无活跃卡片时：有历史则空白占位（历史在 Static 里），无历史则显示 Logo
//
// 视觉规则：
//   - 活跃卡片顶部留空行，与上方 Static 历史清晰分隔
//   - 活跃卡片靠底排列（justifyContent=flex-end）
// ════════════════════════════════════════════════════════════
import { Box, Text, useStdout } from 'ink';
import React, { memo, useMemo } from 'react';
import { createRendererConfig } from './types.js';
import { PandaLogo } from '../primitives/PandaLogo.js';

export interface MessageAreaProps {
  /** 活跃卡片（流式中/工具运行中/待确认） */
  activeCards: React.ReactNode[];
  /** 是否完全无卡片（初次启动） */
  isEmpty: boolean;
  /** 是否有活跃卡片（正在工作） */
  hasActive: boolean;
  /** 容器可用高度（行数）。超出时内部不滚动，靠 Static 上推 */
  height?: number;
}

function MessageAreaInner({ activeCards, isEmpty, hasActive, height }: MessageAreaProps): React.ReactElement {
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;
  const config = useMemo(() => createRendererConfig(cols), [cols]);

  return (
    <Box
      flexDirection="column"
      flexGrow={1}
      flexShrink={0}
      gap={config.cardGap}
      overflow="hidden"
      {...(height ? { height } : {})}
      justifyContent="flex-end"
      paddingLeft={0}
      paddingRight={0}
    >
      {hasActive ? (
        <>
          {/* 顶部空行：与上方 Static scrollback 历史清晰分隔
              （Static 输出与 active 渲染是两层，边界处 marginTop 会丢失，需显式空行） */}
          <Text>{' '}</Text>
          {/* 活跃卡片：靠底排列（justifyContent=flex-end）
              随着输出增长，内容把上方历史往上推，像网页一样 */}
          {activeCards}
        </>
      ) : isEmpty ? (
        // 初次启动无任何卡片：居中显示 Logo
        <Box flexDirection="column" flexGrow={1} justifyContent="center" alignItems="center">
          <PandaLogo />
        </Box>
      ) : (
        // 有历史但无活跃卡片（AI 回复刚完成）：空白占位，保持 Composer 在底部
        <Box flexGrow={1} />
      )}
    </Box>
  );
}

export const MessageArea = memo(MessageAreaInner, (prev, next) =>
  prev.activeCards === next.activeCards &&
  prev.isEmpty === next.isEmpty &&
  prev.hasActive === next.hasActive,
);
