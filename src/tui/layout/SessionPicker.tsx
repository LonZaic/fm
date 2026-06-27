// ════════════════════════════════════════════════════════════
// layout/SessionPicker.tsx — 会话选择器（上下键 + Enter）
// ════════════════════════════════════════════════════════════
// 显示规则（用户需求）：
//   - 不显示文件路径
//   - 显示最后一个用户提示词（截断到 60 字）
//   - 右侧小字显示更新时间，格式：月/日 时:分
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useState } from 'react';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import type { SessionMeta } from '../../services/sessionService.js';

export interface SessionPickerProps {
  sessions: SessionMeta[];
  onSelect: (session: SessionMeta) => void;
  onCancel: () => void;
  onNew: () => void;
}

/** 格式化时间：月/日 时:分（紧凑显示） */
function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function SessionPicker({ sessions, onSelect, onCancel, onNew }: SessionPickerProps): React.ReactElement {
  const [selected, setSelected] = useState(0);

  const items: Array<SessionMeta & { id: string; name: string; updatedAt: number }> = [
    { id: '__new__', name: '＋ 新建会话', updatedAt: 0, createdAt: 0, projectPaths: [] },
    ...sessions,
  ];

  useInput((input, key) => {
    if (key.upArrow) {
      setSelected((s) => Math.max(0, s - 1));
    } else if (key.downArrow) {
      setSelected((s) => Math.min(items.length - 1, s + 1));
    } else if (key.return) {
      const item = items[selected];
      if (!item) return;
      if (item.id === '__new__') onNew();
      else onSelect(item as SessionMeta);
    } else if (key.escape || input === 'q') {
      onCancel();
    }
  });

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box flexDirection="column" marginBottom={1}>
        <Text color={TONE.brand} bold>恢复会话</Text>
        <Text color={FG.meta}>↑↓ 选择 · Enter 进入 · Esc 取消</Text>
      </Box>

      <Box flexDirection="column">
        {items.map((s, i) => {
          const isSelected = i === selected;
          const isNew = s.id === '__new__';
          const prefix = isSelected ? `${GLYPH.chevronRight} ` : '  ';
          const promptColor = isNew ? TONE.ok : (isSelected ? TONE.brand : FG.body);
          // 优先显示最后一条用户消息；没有则回退到会话名
          const displayText = isNew ? s.name : (s.lastPrompt || s.name || '(空会话)');
          const timeText = isNew || !s.updatedAt ? '' : formatTime(s.updatedAt);

          return (
            <Box key={s.id} flexDirection="column">
              <Box flexDirection="row" gap={1} alignItems="center">
                <Text color={isSelected ? TONE.brand : FG.faint}>{prefix}</Text>
                <Text color={promptColor} bold={isSelected} wrap="truncate">
                  {displayText}
                </Text>
                {timeText ? (
                  <Text color={FG.faint}>· {timeText}</Text>
                ) : null}
              </Box>
            </Box>
          );
        })}
      </Box>

      {sessions.length === 0 ? (
        <Box marginTop={1}>
          <Text color={FG.meta}>暂无历史会话</Text>
        </Box>
      ) : null}
    </Box>
  );
}
