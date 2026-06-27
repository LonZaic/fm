// ════════════════════════════════════════════════════════════
// layout/SlashCommandMenu.tsx — 斜杠命令提示菜单
// 用户打 / 时显示所有命令，打字母时过滤
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { listCommandNames } from '../../commands/index.ts';

export interface SlashCommandMenuProps {
  /** 当前输入（不含开头的 /） */
  query: string;
  /** 选中索引 */
  selectedIndex: number;
}

export function SlashCommandMenu({ query, selectedIndex }: SlashCommandMenuProps): React.ReactElement {
  const all = listCommandNames();
  const filtered = query
    ? all.filter((c) => c.name.startsWith(query) || c.aliases?.some((a) => a.startsWith(query)))
    : all;

  if (filtered.length === 0) {
    return (
      <Box flexDirection="column" flexShrink={0}>
        <Text color={FG.meta}>  无匹配命令</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" flexShrink={0} marginTop={0}>
      <Text color={FG.faint}>  {'─'.repeat(48)}</Text>
      {filtered.slice(0, 8).map((cmd, i) => {
        const isSelected = i === selectedIndex;
        const prefix = isSelected ? `${GLYPH.chevronRight}` : ' ';
        const nameColor = isSelected ? TONE.brand : FG.strong;
        const descColor = isSelected ? FG.body : FG.meta;
        const aliasText = cmd.aliases?.length ? `(${cmd.aliases.join(', ')})` : '';
        // 固定宽度对齐：/命令名 占 14 字符，别名占 16 字符，保证列对齐
        const cmdField = `/${cmd.name}`.padEnd(14);
        const aliasField = aliasText ? aliasText.padEnd(16) : ''.padEnd(16);
        return (
          <Box key={cmd.name} flexDirection="row">
            <Text color={isSelected ? TONE.brand : FG.faint}> {prefix} </Text>
            <Text color={nameColor} bold={isSelected}>{cmdField}</Text>
            <Text color={FG.meta}>{aliasField}</Text>
            <Text color={descColor}>{GLYPH.bullet} {cmd.desc}</Text>
          </Box>
        );
      })}
      {filtered.length > 8 ? (
        <Text color={FG.faint}>  … 还有 {filtered.length - 8} 个</Text>
      ) : null}
    </Box>
  );
}

/** 获取过滤后的命令列表（供 Composer 内部使用） */
export function filterCommands(query: string): { name: string; desc: string; aliases?: string[] }[] {
  const all = listCommandNames();
  if (!query) return all;
  return all.filter(
    (c) => c.name.startsWith(query) || c.aliases?.some((a) => a.startsWith(query)),
  );
}
