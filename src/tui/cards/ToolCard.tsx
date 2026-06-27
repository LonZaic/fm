// ════════════════════════════════════════════════════════════
// cards/ToolCard.tsx — 工具调用卡片（彩色过程条子）
// ════════════════════════════════════════════════════════════
// 重新设计（用户需求）：
//   - 每个工具调用 = 一行彩色"条子"（紧凑、易读）
//   - 不同工具类型不同颜色（一眼区分）
//   - 一行一行排列，条子间留空隙
//   - 错误/文件diff 才展开第二行
//
// 色彩语义（柔和高级配色，低饱和度，长时间看不累）：
//   柔绿   → 文件操作 (write/edit/create/delete/patch)  生长/构建
//   暖琥珀 → Shell 命令 (bash/shell/exec)               能量/运行
//   青蓝   → 搜索 (grep/glob/search/find)               探索
//   藏青   → 读取 (read_file/read/cat/ls)               沉静/获取
//   淡紫   → 网络 (fetch/web_search/web_fetch)          远方
//   中灰   → 其他 / MCP                                  中性
//
// 配色原则：
//   - 所有色相饱和度统一在 50-65% 区间，避免某些过艳、某些过暗
//   - 明度统一在 60-70%，保证在深色背景下都不刺眼
//   - 色相分布均匀（绿→琥珀→青→蓝→紫），形成视觉光谱但不冲突
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React, { useEffect, useState } from 'react';
import { Card } from '../primitives/Card.js';
import { Pill } from '../primitives/Pill.js';
import { Spinner } from '../primitives/Spinner.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { clipToCells } from '../utils/wrap.js';
import type { ToolCard as ToolCardData } from '../state/cards.js';

// 柔和高级配色（低饱和度，长时间观看不疲劳）
// 每个色都是 HSL 调过的：S≈55%, L≈65%，在深藏青背景上柔和醒目
const TOOL_TONES = {
  file:   '#7ee787',  // 柔绿（生长）— 文件操作
  shell:  '#e3b341',  // 暖琥珀（能量）— Shell 命令
  search: '#56d4dd',  // 青蓝（探索）— 搜索
  read:   '#79b8ff',  // 藏青蓝（沉静）— 读取
  web:    '#bc8cff',  // 淡紫（远方）— 网络
  mcp:    '#d2a8ff',  // 浅紫（中性）— MCP
  other:  '#8b949e',  // 中灰 — 其他
} as const;

/** 根据工具名返回对应色调 */
function getToolTone(toolName: string): string {
  const name = toolName.toLowerCase();
  // 文件操作
  if (['write_file', 'edit_file', 'create_file', 'delete_file', 'apply_patch', 'str_replace', 'insert_edit'].some(t => name.includes(t))) {
    return TOOL_TONES.file;
  }
  // Shell 命令
  if (['bash', 'shell', 'exec', 'execute', 'terminal', 'run_command'].some(t => name.includes(t))) {
    return TOOL_TONES.shell;
  }
  // 搜索
  if (['grep', 'glob', 'search', 'find', 'ripgrep', 'list'].some(t => name.includes(t))) {
    return TOOL_TONES.search;
  }
  // 读取
  if (['read', 'cat', 'view', 'show'].some(t => name.includes(t))) {
    return TOOL_TONES.read;
  }
  // 网络
  if (['fetch', 'web', 'http', 'url', 'curl'].some(t => name.includes(t))) {
    return TOOL_TONES.web;
  }
  // MCP
  if (name.includes('mcp') || name.startsWith('mcp__')) {
    return TOOL_TONES.mcp;
  }
  return TOOL_TONES.other;
}

/** 估算长任务工具的预计耗时（秒）。返回 null 表示非长任务，不显示进度条 */
function estimateDuration(toolName: string, args: Record<string, unknown>): number | null {
  if (!toolName.toLowerCase().includes('bash') && !toolName.toLowerCase().includes('exec')) return null;
  const cmd = String(args.command || args.cmd || '').toLowerCase();
  if (!cmd) return null;

  // 包管理器安装/下载（耗时长，需要进度条立即可见）
  if (/(\bnpm\s+(i|install|ci)\b|\bpnpm\s+(i|install|add|dlx)\b|\byarn\s+(add|install)\b|\bbun\s+(i|install|add)\b)/.test(cmd)) return 120;
  if (/(\bpip3?\s+install\b|\bpipenv\s+install\b|\bpoetry\s+install\b|\bconda\s+install\b)/.test(cmd)) return 120;
  if (/(\bapt(?:-get)?\s+install\b|\bbrew\s+install\b|\bchoco\s+install\b|\bscoop\s+install\b|\bwinget\s+install\b)/.test(cmd)) return 90;
  if (/(\bcargo\s+(build|install)\b|\brustup\b|\brustc\b)/.test(cmd)) return 120;
  if (/(\bgo\s+(build|install|get|mod\s+download|mod\s+tidy)\b)/.test(cmd)) return 120;
  if (/(\bcomposer\s+install\b|\bbundle\s+install\b|\bgem\s+install\b)/.test(cmd)) return 90;
  // Git 操作（clone/fetch/pull 是网络下载）
  if (/(\bgit\s+clone\b|\bgit\s+fetch\b|\bgit\s+pull\b|\bgit\s+submodule\b)/.test(cmd)) return 120;
  if (/(\bgit\s+push\b)/.test(cmd)) return 60;
  // 直接下载工具
  if (/(\bcurl\s| \bwget\s|\baxel\s|\baria2c?\s)/.test(cmd)) return 120;
  // 构建/编译
  if (/(\bbuild\b|\bcompile\b|\btsc\b|\bwebpack\b|\bvite\s+build\b|\besbuild\b|\brollup\b|\bparcel\b)/.test(cmd)) return 60;
  if (/(\b(?:c)?make\b|\bcmake\b|\bmeson\b|\bbazel\b|\bninja\b)/.test(cmd)) return 60;
  // 测试
  if (/(\btest\b|\bjest\b|\bvitest\b|\bpytest\b|\bgo\s+test\b|\bcargo\s+test\b|\bmocha\b|\bava\b|\bplaywright\s+test\b)/.test(cmd)) return 90;
  // Docker 操作
  if (/(\bdocker\s+(build|pull|push|compose\s+(up|build))\b)/.test(cmd)) return 180;
  // 通用: 任何含 install/download/fetch/setup 的命令都显示进度条
  if (/(install|download|fetch|setup|build|compile|test|deploy)/.test(cmd)) return 60;
  return null;
}

function formatElapsed(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  // 用空格分隔 m/s，避免 0m49s 字母数字黏在一起不易读
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function progressBar(pct: number): string {
  const filled = Math.round(pct * 10);
  return '▓'.repeat(filled) + '░'.repeat(10 - filled);
}

export interface ToolCardProps {
  card: ToolCardData;
  cols: number;
}

function isFileTool(toolName: string): boolean {
  return ['write_file', 'edit_file', 'create_file', 'delete_file', 'apply_patch'].includes(toolName);
}

function extractDiffStats(
  toolName: string,
  args: Record<string, unknown>,
  result?: string,
): { additions: number; deletions: number; path: string } | null {
  const path = String(args.path || args.file_path || args.filePath || args.file || '');
  if (!path) return null;

  let additions = 0;
  let deletions = 0;

  if (result) {
    const lines = result.split('\n');
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++')) additions++;
      else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
    }
  }

  const content = args.content || args.new_content || args.patch;
  if (typeof content === 'string' && !result) {
    const lines = content.split('\n');
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++')) additions++;
      else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
    }
  }

  return { additions, deletions, path };
}

export function ToolCard({ card, cols }: ToolCardProps): React.ReactElement {
  // 按工具类型选色（每个条子一个色）
  const toolTone = getToolTone(card.toolName);
  const headColor = card.isError ? TONE.err : toolTone;
  const statusGlyph = card.isError ? GLYPH.err : card.done ? GLYPH.ok : GLYPH.tool;
  const statusLabel = card.isError ? 'FAIL' : card.done ? 'OK' : 'RUN';

  // 参数摘要
  const argSummary = formatArgs(card.toolName, card.args, Math.max(10, cols - 32));
  const resultPreview = card.result ? clipToCells(card.result.replace(/\n/g, ' '), Math.max(10, cols - 8)) : null;

  // 文件操作 diff 统计
  const isFile = isFileTool(card.toolName);
  const diffStats = isFile ? extractDiffStats(card.toolName, card.args, card.result) : null;

  // 长任务进度条
  const estDuration = estimateDuration(card.toolName, card.args);
  const isLongTask = !card.done && estDuration !== null;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!isLongTask) return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [isLongTask]);
  const pct = isLongTask ? Math.min(elapsed / (estDuration ?? 60), 0.95) : 0;

  return (
    <Card tone={headColor} active={!card.done}>
      {/* 第一行：彩色条子（工具名 + 参数 + 状态） */}
      <Box flexDirection="row" gap={1}>
        <Text color={headColor}>{statusGlyph}</Text>
        <Text color={headColor} bold>{card.toolName}</Text>
        {argSummary ? (
          <Text color={FG.sub} wrap="truncate">{argSummary}</Text>
        ) : null}
        {/* 右侧状态 */}
        <Box flexGrow={1} />
        {!card.done ? <Spinner color={headColor} /> : null}
        <Pill text={statusLabel} color={card.isError ? TONE.err : card.done ? TONE.ok : FG.sub} />
      </Box>

      {/* 长任务进度条 */}
      {isLongTask ? (
        <Box flexDirection="row" gap={1}>
          <Text color={headColor}>{progressBar(pct)}</Text>
          <Text color={FG.meta}>{Math.round(pct * 100)}%</Text>
          <Text color={FG.faint}>[{formatElapsed(elapsed)}]</Text>
        </Box>
      ) : null}

      {/* 高风险操作快照提示（运行中的文件工具：浅黄标注） */}
      {isFile && !card.done ? (
        <Box flexDirection="row" gap={1}>
          <Text color={FG.faint}>{GLYPH.arrow}</Text>
          <Text color="#e6c34a">已生成快照，可随时回退</Text>
        </Box>
      ) : null}

      {/* 文件操作：diff 统计（第二行） */}
      {diffStats && card.done ? (
        <Box flexDirection="row" gap={1}>
          <Text color={FG.meta}>{GLYPH.arrow}</Text>
          <Text color={FG.body}>{diffStats.path}</Text>
          {diffStats.additions > 0 ? <Text color={TONE.ok}>+{diffStats.additions}</Text> : null}
          {diffStats.deletions > 0 ? <Text color={TONE.err}>-{diffStats.deletions}</Text> : null}
        </Box>
      ) : null}

      {/* 错误结果预览（第二行，仅错误时显示） */}
      {card.isError && resultPreview ? (
        <Box flexDirection="row" gap={1}>
          <Text color={TONE.err}>{GLYPH.arrow}</Text>
          <Text color={TONE.err} wrap="wrap">{resultPreview}</Text>
        </Box>
      ) : null}
    </Card>
  );
}

function formatArgs(toolName: string, args: Record<string, unknown>, maxCells: number): string {
  const keys = ['path', 'file_path', 'filePath', 'command', 'cmd', 'pattern', 'query', 'url'];
  for (const k of keys) {
    if (args[k] && typeof args[k] === 'string') {
      return clipToCells(String(args[k]), maxCells);
    }
  }
  const json = JSON.stringify(args);
  return clipToCells(json === '{}' ? '' : json, maxCells);
}
