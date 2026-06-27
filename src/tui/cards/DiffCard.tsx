// ════════════════════════════════════════════════════════════
// cards/DiffCard.tsx — 代码变更卡片（红绿 diff + 语法高亮）
// ════════════════════════════════════════════════════════════
// 升级：add/ctx 行按文件语言做关键字/字符串/注释高亮（对标 OpenCode/CC）
// del 行保持纯红（删除感），不做高亮
import { Box, Text } from 'ink';
import React, { useMemo } from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { Pill } from '../primitives/Pill.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { clipToCells } from '../utils/wrap.js';
import { detectLang, tokenizeLine, type HighlightToken } from '../utils/highlight.js';
import type { DiffCard as DiffCardData } from '../state/cards.js';

export interface DiffCardProps {
  card: DiffCardData;
  cols: number;
}

export function DiffCard({ card, cols }: DiffCardProps): React.ReactElement {
  const headColor = TONE.accent;
  const lineCells = Math.max(20, cols - 8);

  // 从文件路径推断语言（undefined = 不支持，回退纯色）
  const lang = useMemo(() => detectLang(card.filePath), [card.filePath]);

  // 收集所有 diff 行
  const allLines: { type: DiffLineType; text: string }[] = [];
  for (const hunk of card.hunks) {
    allLines.push({ type: 'hunk', text: `@@ -${hunk.oldStart},+${hunk.newStart} @@` });
    for (const line of hunk.lines) {
      allLines.push({ type: line.type, text: line.text });
    }
  }

  // 最多显示 30 行
  const MAX_LINES = 30;
  const visible = allLines.length > MAX_LINES ? allLines.slice(-MAX_LINES) : allLines;
  const hiddenCount = allLines.length - visible.length;

  return (
    <Card tone={headColor} active={!card.done}>
      <CardHeader
        glyph={GLYPH.diff}
        glyphColor={headColor}
        title={clipToCells(card.filePath, cols - 20)}
        titleColor={FG.strong}
        right={
          <>
            {card.additions > 0 ? <Pill text={`+${card.additions}`} color={TONE.ok} /> : null}
            {card.deletions > 0 ? <Pill text={`-${card.deletions}`} color={TONE.err} /> : null}
          </>
        }
      />
      {hiddenCount > 0 ? <Text color={FG.meta}>… {hiddenCount} 行 …</Text> : null}
      {visible.map((line, i) => (
        <DiffLineView key={i} type={line.type} text={line.text} cells={lineCells} lang={lang} />
      ))}
    </Card>
  );
}

type DiffLineType = 'add' | 'del' | 'ctx' | 'hunk';

function DiffLineView({ type, text, cells, lang }: {
  type: DiffLineType;
  text: string;
  cells: number;
  lang?: string;
}): React.ReactElement {
  const prefix = type === 'add' ? '+' : type === 'del' ? '-' : type === 'hunk' ? '' : ' ';
  const lineColor = type === 'add' ? TONE.ok : type === 'del' ? TONE.err : type === 'hunk' ? TONE.accent : FG.body;
  const contentCells = cells - 1;

  // del 行：纯红，不做语法高亮（保持删除感）
  // add/ctx 行：按语言高亮关键字/字符串/注释
  if (type === 'del' || type === 'hunk' || !lang) {
    const clipped = clipToCells(text, contentCells);
    return (
      <Text color={lineColor} wrap="truncate">
        {prefix}
        {clipped}
      </Text>
    );
  }

  // add/ctx 行：语法高亮
  const tokens = clipTokens(tokenizeLine(text, lang), contentCells);
  return (
    <Text wrap="truncate">
      <Text color={lineColor}>{prefix}</Text>
      {tokens.map((t, i) => (
        <Text key={i} color={t.color ?? lineColor}>{t.text}</Text>
      ))}
    </Text>
  );
}

/** 把 token 数组截断到最大字符数（超长截断，防止换行） */
function clipTokens(tokens: HighlightToken[], maxCells: number): HighlightToken[] {
  let used = 0;
  const out: HighlightToken[] = [];
  for (const t of tokens) {
    if (used >= maxCells) break;
    const remaining = maxCells - used;
    if (t.text.length <= remaining) {
      out.push(t);
      used += t.text.length;
    } else {
      out.push({ text: t.text.slice(0, remaining), color: t.color });
      used = maxCells;
    }
  }
  return out;
}
