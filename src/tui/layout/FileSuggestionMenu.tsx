// ════════════════════════════════════════════════════════════
// layout/FileSuggestionMenu.tsx — @文件补全菜单
// ════════════════════════════════════════════════════════════
// 当输入框出现 @ 时弹出，列出匹配文件
// ↑↓ 选择 · Tab/Enter 补全 · Esc 取消
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { FG, TONE } from '../theme/tokens.js';
import type { FileSuggestionItem } from '../../services/fileSuggestions.ts';

export interface FileSuggestionMenuProps {
  items: FileSuggestionItem[];
  selected: number;
  visible?: boolean;
}

export function FileSuggestionMenu({
  items,
  selected,
  visible = true,
}: FileSuggestionMenuProps): React.ReactElement | null {
  if (!visible || items.length === 0) return null;

  const maxShow = Math.min(items.length, 8);
  const startIdx = Math.max(0, selected - 3);
  const visibleItems = items.slice(startIdx, startIdx + maxShow);

  return (
    <Box flexDirection="column" paddingLeft={2} marginBottom={0}>
      {visibleItems.map((item, i) => {
        const realIdx = startIdx + i;
        const isSel = realIdx === selected;
        return (
          <Box key={item.path} gap={1}>
            <Text color={isSel ? TONE.brand : FG.faint}>
              {isSel ? '▸' : ' '}
            </Text>
            <Text color={isSel ? TONE.brand : FG.body} bold={isSel}>
              {item.label}
            </Text>
            {item.dir && (
              <Text color={FG.faint}>
                {item.dir}
              </Text>
            )}
            {item.isDirectory && (
              <Text color={FG.faint}>/</Text>
            )}
          </Box>
        );
      })}
      {items.length > maxShow && (
        <Text color={FG.faint}>  +{items.length - maxShow} 项</Text>
      )}
      <Text color={FG.faint}>↑↓ 选择 · Tab/Enter 补全 · Esc 取消</Text>
    </Box>
  );
}
