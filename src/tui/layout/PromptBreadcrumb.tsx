// ════════════════════════════════════════════════════════════
// layout/PromptBreadcrumb.tsx — 顶部"上一个提示词"面包条
// ════════════════════════════════════════════════════════════
// 用户要求：滑动查看历史时，顶部实时显示上一个提示词，
// 再滑显示再上一个，方便回顾。淡蓝色背景 + 灰色字体长条。
//
// 实现：
//   - 当前轮次进行中（running=true）→ 显示当前提示词
//   - 空闲时 → 显示上一个提示词（lastPrompt）
//   - 无历史 → 不渲染
//   - 文本超长截断（不换行，保持单行薄条）
// ════════════════════════════════════════════════════════════
import { Box, Text, useStdout } from 'ink';
import React from 'react';
import { useAgentState } from '../state/store.js';

export function PromptBreadcrumb(): React.ReactElement | null {
  const running = useAgentState((s) => s.running);
  const currentPrompt = useAgentState((s) => s.currentPrompt);
  const lastPrompt = useAgentState((s) => s.lastPrompt);
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;

  // 进行中显示当前；空闲显示上一个
  const text = running ? currentPrompt : lastPrompt;
  if (!text) return null;

  // 截断：留出 "▸ 上一个提示词: " 前缀空间
  const prefix = running ? '▸ 当前: ' : '▸ 上一个提示词: ';
  const maxTextLen = Math.max(10, cols - prefix.length - 2);
  const display = text.length > maxTextLen ? `${text.slice(0, maxTextLen)}…` : text;

  return (
    <Box flexShrink={0}>
      <Text backgroundColor="#1e3a5f" color="gray" wrap="truncate">
        {prefix}
        {display}
      </Text>
    </Box>
  );
}
