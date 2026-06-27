// ════════════════════════════════════════════════════════════
// primitives/PandaLogo.tsx — 启动欢迎横幅（精简版）
//
// 布局（两行，水平居中）：
//   ┌──────────────────────────────────────┐
//   │   ██████╗ ██████╗ ...  +  ★（6行高大五角星）│  ← F O R G E + 单颗大★
//   │         造  星                       │  ← 造星（保留样式）
//   └──────────────────────────────────────┘
//
// 用户要求：
//   - 去掉 panda logo 和底下副标题文字
//   - 只保留 FORGE★ 和 造星
//   - ★ 只保留一颗，高度和字母一样高（6 行）
//   - R 和 G 重新画，让它们有区分度（不像）
//   - 大字母和造星样式颜色都保留
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';

// ─── 字母高度统一为 6 行 ───────────────────────────────────
const LETTER_HEIGHT = 6;

// ─── F 字母（8 字符宽）───
const LETTER_F: string[] = [
  '███████╗',
  '██╔════╝',
  '█████╗  ',
  '██╔══╝  ',
  '██║     ',
  '╚═╝     ',
];

// ─── O 字母（9 字符宽）───
const LETTER_O: string[] = [
  ' ██████╗ ',
  '██╔═══██╗',
  '██║   ██║',
  '██║   ██║',
  '╚██████╔╝',
  ' ╚═════╝ ',
];

// ─── R 字母（重新设计：有对角线腿，区分于 P）
//      最后一行用对角线 ╔╗ 表示 R 的"腿"斜出去 ───
const LETTER_R: string[] = [
  '███████╗ ',
  '██╔═══██╗',
  '██████╔╝',
  '██╔═══██╗',
  '██║  ╚██╗',
  '╚═╝   ╚═╝',
];

// ─── G 字母（重新设计：中间有横钩伸进内部，区分于 O/C）
//      第 4 行██║  ███╗ 表示 G 的横钩 ───
const LETTER_G: string[] = [
  ' ██████╗ ',
  '██╔═══██╗',
  '██║      ',
  '██║  ███╗',
  '╚██████╔╝',
  ' ╚═════╝ ',
];

// ─── E 字母（8 字符宽）───
const LETTER_E: string[] = [
  '███████╗',
  '██╔════╝',
  '█████╗  ',
  '██╔════╝',
  '███████╗',
  '╚══════╝',
];

// ─── 拼接 F+O+R+G+E（逐行拼接，保证等高对齐）───
const FORGE_LINES: string[] = Array.from({ length: LETTER_HEIGHT }, (_, i) =>
  LETTER_F[i] + LETTER_O[i] + LETTER_R[i] + LETTER_G[i] + LETTER_E[i],
);

// ─── 黄色渐变（金黄→亮黄，保留现有渐变美感）───
const FORGE_COLORS: string[] = [
  '#FFD700',  // 金黄
  '#FFE033',
  '#FFEB66',
  '#FFF199',
  '#FFFF66',
  '#FFFF00',  // 亮黄
];

// ─── 单颗大五角星（6 行高，与字母等高，实心 block 画法）───
// 用户要求："只保留一颗★然后高度和前面字母一样高"
// 用 block 字符画一个 6 行高的实心五角星（5 个尖角：上/左上/右上/左下/右下）
const STAR_LINES: string[] = [
  '    ███    ',
  '   █████   ',
  '  ███████  ',
  ' █████████ ',
  '███   ███  ',
  ' █     █   ',
];

const STAR_COLORS: string[] = [
  '#FFFF00',
  '#FFFF33',
  '#FFFF66',
  '#FFD700',
  '#FFCC00',
  '#FFB800',
];

export interface PandaLogoProps {
  showText?: boolean;
}

export function PandaLogo({ showText = true }: PandaLogoProps): React.ReactElement {
  return (
    <Box flexDirection="column" alignItems="center" gap={0}>
      {/* ═══ 第一行：F O R G E + 单颗大★（黄色，水平居中）═══ */}
      <Box flexDirection="row" gap={2} alignItems="flex-start">
        {/* 五个字母拼接（黄色渐变）*/}
        <Box flexDirection="column">
          {FORGE_LINES.map((line, i) => (
            <Text key={i} color={FORGE_COLORS[i]} bold>
              {line}
            </Text>
          ))}
        </Box>
        {/* 单颗大五角星（6 行高，与字母等高）*/}
        <Box flexDirection="column">
          {STAR_LINES.map((line, i) => (
            <Text key={i} color={STAR_COLORS[i]} bold>
              {line}
            </Text>
          ))}
        </Box>
      </Box>

      {/* ═══ 第二行：造星（保留现有样式和颜色）═══ */}
      {showText ? (
        <Box flexDirection="row" gap={4} marginTop={1}>
          <Text color="#FFD700" bold>
            造
          </Text>
          <Text color="#FFFF00" bold>
            星
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}
