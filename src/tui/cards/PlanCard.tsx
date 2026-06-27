// ════════════════════════════════════════════════════════════
// cards/PlanCard.tsx — 计划卡片（融入 AI 输出流，像 Claude 的 todo list）
// ════════════════════════════════════════════════════════════
// 设计理念（和 Claude Code 的 todo list 一致）：
//   1. 计划表作为一张卡片融入 AI 输出流（不是固定边栏）
//   2. AI 一步一步做 → 做完一条划掉一条（✓ + 删除线）
//   3. 同一张卡片原地更新（保持位置不跳动，用户能看到进度推进）
//   4. doing 的显示 ◐ + 主色高亮
//
// 视觉规范：
//   - 字体小一点（用 FG.faint/meta 等次级色，不抢眼）
//   - 整齐对齐：序号 + 状态符 + 标题 列对齐
//   - 删除线：终端无原生删除线，用 `~text~` + 灰色表示已完成
//   - 全部完成：卡片变绿 + ✓ 计划全部完成
// ════════════════════════════════════════════════════════════
import { Box, Text } from 'ink';
import React from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { FG, TONE } from '../theme/tokens.js';
import type { PlanCard as PlanCardData } from '../state/cards.js';
import { useLang, t } from '../../i18n/index.js';

export interface PlanCardProps {
  card: PlanCardData;
}

// 状态 → (glyph, color) — 字符窄一点，整齐
const STATUS: Record<string, { glyph: string; color: string }> = {
  pending:      { glyph: '○', color: FG.faint },
  in_progress:  { glyph: '◐', color: TONE.brand },
  done:         { glyph: '✓', color: TONE.ok },
  skipped:      { glyph: '×', color: FG.faint },
};

export function PlanCard({ card }: PlanCardProps): React.ReactElement {
  const doneCount = card.steps.filter((s) => s.status === 'done').length;
  const totalCount = card.steps.length;
  const allDone = doneCount === totalCount;
  const tone = allDone ? TONE.ok : TONE.brand;
  useLang();  // 订阅语言变化

  return (
    <Card tone={tone} active={!allDone}>
      <CardHeader
        title="PLAN"
        titleColor={tone}
        subtitle={card.title}
        meta={[{ text: t('plan.progress', { done: doneCount, total: totalCount }), color: allDone ? TONE.ok : FG.faint }]}
      />
      {/* 步骤列表：小字、整齐列对齐 */}
      <Box flexDirection="column" gap={0}>
        {card.steps.map((s, i) => {
          const st = STATUS[s.status] ?? STATUS.pending!;
          const isDone = s.status === 'done';
          const isDoing = s.status === 'in_progress';
          // 序号宽度统一（2位补零，整齐）
          const num = String(i + 1).padStart(2, ' ');
          return (
            <Box key={s.id ?? i} flexDirection="row" gap={1}>
              {/* 状态符（固定1字符宽） */}
              <Text color={st.color}>{st.glyph}</Text>
              {/* 序号（灰色小字，固定2字符宽，整齐对齐） */}
              <Text color={FG.faint}>{num}.</Text>
              {/* 标题：done=灰色+~删除线~；doing=主色加粗；pending=次级灰 */}
              {isDone ? (
                <Text color={FG.faint}>~{s.title}~</Text>
              ) : (
                <Text color={isDoing ? TONE.brand : FG.meta} bold={isDoing}>
                  {s.title}
                </Text>
              )}
              {s.detail ? <Text color={FG.faint}> · {s.detail}</Text> : null}
            </Box>
          );
        })}
      </Box>
      {/* 全部完成提示 */}
      {allDone ? (
        <Text color={TONE.ok}> {t('plan.all_done')}</Text>
      ) : null}
    </Card>
  );
}
