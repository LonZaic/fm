// ════════════════════════════════════════════════════════════
// layout/AskUserOverlay.tsx — ask_user 弹窗（↑↓ 选择，Enter 确认）
// ════════════════════════════════════════════════════════════
import React, { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { FG, TONE } from '../theme/tokens.js';

export interface AskUserQuestion {
  question: string;
  options: string[];
  multi: boolean;
  timestamp: number;
}

export interface AskUserOverlayProps {
  question: AskUserQuestion;
  onAnswer: (answer: string | string[]) => void;
}

export function AskUserOverlay({ question, onAnswer }: AskUserOverlayProps): React.ReactElement {
  const hasOptions = question.options.length > 0;
  const [selected, setSelected] = useState(0);
  const [multiSelected, setMultiSelected] = useState<Set<number>>(new Set());

  useInput((input, key) => {
    if (!hasOptions) {
      // 无选项 → 任意键都关闭（让用户用输入框回复）
      if (key.return) {
        onAnswer('(自由输入，请在下方输入框回复)');
      }
      return;
    }

    if (key.upArrow) {
      setSelected(s => Math.max(0, s - 1));
    } else if (key.downArrow) {
      setSelected(s => Math.min(question.options.length - 1, s + 1));
    } else if (key.return) {
      if (question.multi) {
        onAnswer(Array.from(multiSelected).map(i => question.options[i]).filter(Boolean));
      } else {
        onAnswer(question.options[selected] ?? '');
      }
    } else if (question.multi && (input === ' ' || key.tab)) {
      // 多选：空格/Tab 切换选中
      setMultiSelected(prev => {
        const next = new Set(prev);
        if (next.has(selected)) next.delete(selected);
        else next.add(selected);
        return next;
      });
    }
  });

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={TONE.brand}
      paddingX={2}
      paddingY={1}
      marginY={1}
    >
      <Text color={TONE.brand} bold>
        ❓ {question.question}
      </Text>

      {hasOptions ? (
        <Box flexDirection="column" marginTop={1}>
          {question.options.map((opt, i) => {
            const isSelected = i === selected;
            const isMultiChecked = question.multi && multiSelected.has(i);
            const pointer = isSelected ? '▶' : ' ';
            const check = question.multi ? (isMultiChecked ? '☑' : '☐') : (isSelected ? '◉' : '○');
            return (
              <Text key={i} color={isSelected ? TONE.brand : FG.body} bold={isSelected}>
                {pointer} {check} {opt}
              </Text>
            );
          })}
          <Box marginTop={1}>
            <Text color={FG.faint}>
              {question.multi
                ? '↑↓ 移动 · 空格切换选中 · Enter 确认'
                : '↑↓ 选择 · Enter 确认'}
            </Text>
          </Box>
        </Box>
      ) : (
        <Box marginTop={1}>
          <Text color={FG.faint}>（请在下方输入框回复，按 Enter 发送）</Text>
        </Box>
      )}
    </Box>
  );
}
