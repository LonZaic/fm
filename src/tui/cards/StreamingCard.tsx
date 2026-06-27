// ════════════════════════════════════════════════════════════
// cards/StreamingCard.tsx — AI 流式回复卡片（简约高级设计）
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React, { useEffect, useDeferredValue, useRef, useState } from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { Pill } from '../primitives/Pill.js';
import { Spinner } from '../primitives/Spinner.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText, formatNum } from '../utils/wrap.js';
import { estimateTokens, formatTokens } from '../utils/tokens.js';
import type { StreamingCard as StreamingCardData } from '../state/cards.js';

export interface StreamingCardProps {
  card: StreamingCardData;
  cols: number;
}

// ═══ Markdown 渲染：完成后把 **bold** / `code` / # 标题 渲染成 Ink 元素 ═══
// 用户痛点："最后的输出不要有 * 那些"
// 方案：流式中显示原始文本（保持实时），完成后渲染 markdown
// - **bold** → <Text bold>
// - `code` → <Text color={accent}>
// - # heading → <Text bold> 加颜色
// - - item / * item → • item（去掉 - 和 * 前缀，用 •）
// - 单独的 * → 去掉

/** 渲染 inline markdown（**bold** / `code` / *italic*）为 React 节点 */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let remaining = text;
  let key = 0;

  while (remaining.length > 0) {
    // **bold**
    const boldMatch = remaining.match(/^\*\*(.+?)\*\*/);
    if (boldMatch) {
      nodes.push(
        <Text key={`${keyPrefix}-${key++}`} bold>
          {boldMatch[1]}
        </Text>,
      );
      remaining = remaining.slice(boldMatch[0].length);
      continue;
    }
    // `code`
    const codeMatch = remaining.match(/^`([^`]+?)`/);
    if (codeMatch) {
      nodes.push(
        <Text key={`${keyPrefix}-${key++}`} color={TONE.accent}>
          {codeMatch[1]}
        </Text>,
      );
      remaining = remaining.slice(codeMatch[0].length);
      continue;
    }
    // *italic* → 终端不支持斜体，直接去掉 * 保留文字
    const italicMatch = remaining.match(/^\*([^*]+?)\*/);
    if (italicMatch) {
      nodes.push(<Text key={`${keyPrefix}-${key++}`}>{italicMatch[1]}</Text>);
      remaining = remaining.slice(italicMatch[0].length);
      continue;
    }
    // 取下一个特殊字符前的普通文本
    const nextSpecial = remaining.search(/[`*]/);
    if (nextSpecial === -1) {
      nodes.push(<Text key={`${keyPrefix}-${key++}`}>{remaining}</Text>);
      break;
    }
    nodes.push(
      <Text key={`${keyPrefix}-${key++}`}>{remaining.slice(0, nextSpecial)}</Text>,
    );
    remaining = remaining.slice(nextSpecial);
  }
  return nodes;
}

/** 渲染一行 markdown（标题 / 列表 / 代码块 / 普通行）
 *  输出格式优化（用户需求：清晰整齐，一行一行有空隙）
 *  - 标题前后留空行（视觉分隔）
 *  - 列表组前后留空行（一组 bullet 整体呼吸）
 *  - 代码块 ``` 显示为淡色分隔线，不丢弃内容
 *  - 普通行 wrap="wrap"，长行自动换行，不截断
 *  - 段落间由 markdown 空行分隔，渲染为空白行
 */
function renderMarkdownLine(line: string, idx: number, cols: number, prevLine?: string, nextLine?: string): React.ReactNode {
  // 标题：# / ## / ###
  const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
  if (headingMatch) {
    const level = headingMatch[1].length;
    return (
      <Box key={idx} flexDirection="column">
        {idx > 0 ? <Text>{' '}</Text> : null}
        <Text bold color={level === 1 ? TONE.brand : FG.strong}>
          {headingMatch[2]}
        </Text>
      </Box>
    );
  }
  // 列表项：- / * / 1.
  const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
  if (listMatch) {
    const indent = listMatch[1];
    const marker = listMatch[2];
    // 数字列表保留数字，符号列表用 •
    const displayMarker = /^\d+\.$/.test(marker) ? marker : '•';
    // 列表组开始（上一行不是列表）→ 前面加空行，让列表组和上文有呼吸
    const prevIsList = prevLine ? /^(\s*)([-*]|\d+\.)\s+/.test(prevLine) : false;
    return (
      <Box key={idx} flexDirection="column">
        {!prevIsList && idx > 0 ? <Text>{' '}</Text> : null}
        <Text color={FG.body} wrap="wrap">
          {indent}
          <Text color={TONE.brand}>{displayMarker}</Text> {renderInline(listMatch[3], `l${idx}`)}
        </Text>
      </Box>
    );
  }
  // 代码块 ``` 标记 → 显示为淡色分隔线（不丢弃，让用户知道是代码块边界）
  if (line.trim().startsWith('```')) {
    const lang = line.trim().slice(3);
    return (
      <Box key={idx} flexDirection="column">
        {idx > 0 ? <Text>{' '}</Text> : null}
        <Text color={FG.faint}>
          {'─'.repeat(Math.max(8, Math.min(cols - 4, 40)))}{lang ? ` ${lang} ` : ''}
        </Text>
      </Box>
    );
  }
  // 引用 >
  const quoteMatch = line.match(/^>\s*(.*)$/);
  if (quoteMatch) {
    return (
      <Text key={idx} color={FG.sub} wrap="wrap">
        {'  '}{renderInline(quoteMatch[1], `q${idx}`)}
      </Text>
    );
  }
  // 空行 → 渲染为空（保留段落间距）
  if (line.trim() === '') {
    return <Text key={idx}>{' '}</Text>;
  }
  // 普通行：wrap="wrap"，长行自动换行
  // 正式输出报告用近白色（FG.strong），让正文醒目如专业文档
  return (
    <Text key={idx} color={FG.strong} wrap="wrap">
      {renderInline(line, `p${idx}`)}
    </Text>
  );
}

export function StreamingCard({ card, cols }: StreamingCardProps): React.ReactElement {
  const lineCells = Math.max(20, cols - 4);
  // useDeferredValue：流式 token 高频到达时，延迟渲染文本避免卡顿
  const deferredText = useDeferredValue(card.text);
  const lines = wrapText(deferredText, lineCells);
  // 流式中：只显示最后 N 行（避免无限增长撑爆屏幕 + 性能）
  // 完成后：显示全部行（进入 Static scrollback，终端原生滚动处理）
  const MAX_STREAMING_LINES = 200;
  const visible = card.done
    ? lines
    : (lines.length > MAX_STREAMING_LINES ? lines.slice(-MAX_STREAMING_LINES) : lines);
  const hiddenCount = lines.length - visible.length;

  // token 速率计算
  const [rate, setRate] = useState(0);
  const lastLen = useRef(0);
  const lastTime = useRef(Date.now());
  useEffect(() => {
    if (card.done || card.aborted) return;
    const now = Date.now();
    const dt = (now - lastTime.current) / 1000;
    if (dt >= 0.5) {
      const dl = card.text.length - lastLen.current;
      setRate(dt > 0 ? Math.round(dl / dt) : 0);
      lastLen.current = card.text.length;
      lastTime.current = now;
    }
  }, [card.text, card.done, card.aborted]);

  // 简约头部：AI 流式中=蓝（中性主色），完成=蓝，中断=红
  // 用户要求：去掉黄色泛滥，流式过程用中性主色而不是警告色
  const headColor = card.aborted ? TONE.err : TONE.brand;
  const headLabel = card.aborted ? '已中断' : card.done ? 'ASSISTANT' : '输出中';
  const tokenCount = estimateTokens(deferredText);

  return (
    <Card tone={headColor} active={!card.done}>
      <CardHeader
        glyph={GLYPH.assistant}
        glyphColor={headColor}
        title={headLabel}
        titleColor={headColor}
        right={
          <>
            {!card.done && !card.aborted ? <Spinner color={TONE.brand} /> : null}
            {card.model ? <Pill text={card.model} color={FG.sub} /> : null}
            {!card.done && !card.aborted && rate > 0 ? (
              <Pill text={`${formatNum(rate)} c/s`} color={FG.meta} />
            ) : null}
            <Pill text={`token:${formatTokens(tokenCount)}`} color={FG.meta} />
          </>
        }
      />
      {hiddenCount > 0 ? (
        <Text color={FG.meta}>… {hiddenCount} 行已折叠 …</Text>
      ) : null}
      {visible.map((line, i) =>
        card.done
          ? renderMarkdownLine(line, i, cols, visible[i - 1], visible[i + 1])
          : (
              // 流式中：用 wrap（不截断），保证长行可见
              // 正式输出报告用近白色（FG.strong）让正文更醒目
              <Text key={i} color={card.aborted ? FG.meta : FG.strong} wrap="wrap">
                {line}
              </Text>
            ),
      )}
    </Card>
  );
}
