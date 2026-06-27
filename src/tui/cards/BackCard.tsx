// ════════════════════════════════════════════════════════════
// cards/BackCard.tsx — /back 回退选择卡片（交互式）
// ════════════════════════════════════════════════════════════
// 用户需求：
//   /back → 显示最近3版快照 → ↑↓ 选择 → Enter 确认回退
//   每版后面有 AI/工具总结（这一版改了什么）
//
// 数据来源：file-history.ts 的 listSnapshots
//   - 每轮 AI 工具执行后自动拍快照（makeSnapshot）
//   - summary = 本轮工具调用摘要（write_file(x.ts) · cmd(npm test)）
//
// 回退操作：调 rewindToSnapshot(messageId) 恢复所有跟踪文件
//   - 文件在快照存在 → 恢复内容
//   - 文件在快照是 null（原本不存在）→ 删除
//   - 文件在快照后新建 → 删除
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useState } from 'react';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { useStore } from '../state/store.js';
import { rewindToSnapshot } from '../../core/agent/file-history.js';
import type { BackCard as BackCardT } from '../state/cards.js';

export interface BackCardProps {
  card: BackCardT;
}

/** 格式化时间：紧凑显示 */
function formatTime(ts: number): string {
  const d = new Date(ts);
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BackCard({ card }: BackCardProps): React.ReactElement {
  const { updateCard } = useStore();
  const [selected, setSelected] = useState(0);

  useInput((input, key) => {
    if (card.status !== 'pending') return;
    if (key.upArrow) {
      setSelected((s) => (s - 1 + card.snapshots.length) % card.snapshots.length);
      return;
    }
    if (key.downArrow) {
      setSelected((s) => (s + 1) % card.snapshots.length);
      return;
    }
    if (key.escape || input === 'q') {
      updateCard(card.id, { status: 'cancelled' });
      return;
    }
    if (key.return) {
      const snap = card.snapshots[selected];
      if (!snap) return;
      // 标记 restoring → 执行回退 → 标记 done
      updateCard(card.id, { status: 'restoring', selected });
      rewindToSnapshot(snap.messageId)
        .then((changed) => {
          const fileList = changed.length > 0
            ? changed.map(f => `  • ${f}`).join('\n')
            : '  (无文件改动，已是该状态)';
          updateCard(card.id, {
            status: 'done',
            resultMessage: `已回退到版本 ${selected + 1}（${snap.summary}）\n恢复了 ${changed.length} 个文件:\n${fileList}`,
          });
        })
        .catch((e: any) => {
          updateCard(card.id, {
            status: 'done',
            resultMessage: `回退失败: ${e?.message || e}`,
          });
        });
    }
  });

  // 已完成/已取消：显示结果
  if (card.status === 'done' || card.status === 'cancelled') {
    const isDone = card.status === 'done';
    return (
      <Card tone={isDone ? TONE.ok : TONE.warn} active={false}>
        <CardHeader
          glyph={isDone ? GLYPH.ok : GLYPH.cross}
          glyphColor={isDone ? TONE.ok : TONE.warn}
          title="BACK"
          titleColor={isDone ? TONE.ok : TONE.warn}
          meta={[{ text: isDone ? '已回退' : '已取消' }]}
        />
        {card.resultMessage ? (
          <Text color={FG.body}>{card.resultMessage}</Text>
        ) : null}
      </Card>
    );
  }

  // restoring 状态
  if (card.status === 'restoring') {
    return (
      <Card tone={TONE.brand} active={true}>
        <CardHeader
          glyph={GLYPH.info}
          glyphColor={TONE.brand}
          title="BACK"
          titleColor={TONE.brand}
          meta={[{ text: '正在回退…' }]}
        />
        <Text color={FG.meta}>正在恢复文件到选定版本…</Text>
      </Card>
    );
  }

  // pending 状态：显示选择列表
  return (
    <Card tone={TONE.accent} active={true}>
      <CardHeader
        glyph={GLYPH.arrow}
        glyphColor={TONE.accent}
        title="BACK"
        titleColor={TONE.accent}
        meta={[{ text: `${card.snapshots.length} 个版本可回退` }]}
      />
      <Text color={FG.meta}>选择要回退到的版本 · ↑↓ 选择 · Enter 确认 · Esc 取消</Text>
      <Box flexDirection="column" marginTop={1}>
        {card.snapshots.map((snap, i) => {
          const isSelected = i === selected;
          const num = i + 1;
          return (
            <Box key={snap.messageId} flexDirection="row" gap={1}>
              <Text color={isSelected ? TONE.brand : FG.faint}>
                {isSelected ? '▸' : ' '}
              </Text>
              <Text color={isSelected ? TONE.brand : FG.sub} bold={isSelected}>
                {num}.
              </Text>
              <Text color={isSelected ? TONE.accent : FG.body} bold={isSelected}>
                {snap.summary || '(无总结)'}
              </Text>
              <Text color={FG.faint}>
                · {snap.fileCount} 文件 · {formatTime(snap.timestamp)}
              </Text>
            </Box>
          );
        })}
      </Box>
    </Card>
  );
}
