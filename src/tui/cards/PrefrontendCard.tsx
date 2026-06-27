// ════════════════════════════════════════════════════════════
// cards/PrefrontendCard.tsx — 前端风格选择卡片（交互式）
// 流程：选风格 → AI 生成线框预览 → 用户确认/换/微调
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useState } from 'react';
import { Card } from '../primitives/Card.js';
import { CardHeader } from '../primitives/CardHeader.js';
import { Pill } from '../primitives/Pill.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { PRESET_STYLES, type FrontendStyle } from '../../services/prefrontend.ts';

export type PrefrontendPhase = 'select' | 'preview' | 'confirm' | 'done';

export interface PrefrontendCardProps {
  /** 预览的线框图（AI 生成后传入） */
  wireframe?: string;
  /** 当前选中的风格 */
  selectedStyle?: FrontendStyle;
  /** 阶段 */
  phase: PrefrontendPhase;
  /** 用户选择风格时回调 */
  onSelectStyle?: (style: FrontendStyle) => void;
  /** 用户确认/换/微调时回调 */
  onConfirm?: (action: 'use' | 'change' | 'tweak', tweakDesc?: string) => void;
}

export function PrefrontendCard({
  wireframe,
  selectedStyle,
  phase,
  onSelectStyle,
  onConfirm,
}: PrefrontendCardProps): React.ReactElement {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [tweakMode, setTweakMode] = useState(false);
  const [tweakText, setTweakText] = useState('');

  useInput((input, key) => {
    if (phase === 'select') {
      if (key.upArrow) {
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (key.downArrow) {
        setSelectedIdx((i) => Math.min(PRESET_STYLES.length - 1, i + 1));
      } else if (key.return) {
        onSelectStyle?.(PRESET_STYLES[selectedIdx]!);
      } else if (/^[1-9]$/.test(input)) {
        const idx = parseInt(input, 10) - 1;
        if (idx < PRESET_STYLES.length) {
          setSelectedIdx(idx);
          onSelectStyle?.(PRESET_STYLES[idx]!);
        }
      }
    } else if (phase === 'confirm') {
      if (tweakMode) {
        if (key.return) {
          onConfirm?.('tweak', tweakText);
          setTweakMode(false);
          setTweakText('');
        } else if (key.backspace || key.delete) {
          setTweakText((t) => t.slice(0, -1));
        } else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
          setTweakText((t) => t + input);
        }
      } else {
        if (input === 'y' || key.return) {
          onConfirm?.('use');
        } else if (input === 'n') {
          onConfirm?.('change');
        } else if (input === 't') {
          setTweakMode(true);
        }
      }
    }
  });

  return (
    <Card tone={TONE.accent} active={true}>
      <CardHeader
        glyph={GLYPH.square}
        glyphColor={TONE.accent}
        title="PREFRONTEND"
        titleColor={TONE.accent}
        subtitle="前端风格预选"
        meta={selectedStyle ? [{ text: selectedStyle.name, color: TONE.brand }] : []}
      />

      {phase === 'select' ? (
        <Box flexDirection="column">
          <Text color={FG.sub}>检测到前端需求，选择你喜欢的风格：</Text>
          {PRESET_STYLES.map((s, i) => {
            const isSelected = i === selectedIdx;
            const prefix = isSelected ? `${GLYPH.chevronRight} ` : '  ';
            return (
              <Box key={s.key} flexDirection="row" gap={1}>
                <Text color={isSelected ? TONE.brand : FG.faint}>{prefix}</Text>
                <Text color={isSelected ? TONE.brand : FG.meta}>{i + 1}.</Text>
                <Text color={isSelected ? FG.strong : FG.body} bold={isSelected}>{s.name}</Text>
                <Text color={FG.meta}> {GLYPH.bullet} {s.description}</Text>
              </Box>
            );
          })}
          <Text color={FG.faint}>  ↑↓ 选择 · Enter 确认 · 数字键直达</Text>
        </Box>
      ) : null}

      {phase === 'preview' || phase === 'confirm' ? (
        <Box flexDirection="column">
          {selectedStyle ? (
            <Box flexDirection="row" gap={1} marginBottom={0}>
              <Text color={FG.meta}>已选:</Text>
              <Text color={TONE.brand} bold>{selectedStyle.name}</Text>
              <Text color={FG.meta}>{GLYPH.bullet} {selectedStyle.colors}</Text>
            </Box>
          ) : null}
          {wireframe ? (
            <Box flexDirection="column" marginTop={0}>
              {wireframe.split('\n').map((line, i) => (
                <Text key={i} color={FG.body}>{line}</Text>
              ))}
            </Box>
          ) : (
            <Text color={FG.meta}>  {GLYPH.ellipsis} AI 正在生成线框预览 {GLYPH.ellipsis}</Text>
          )}
        </Box>
      ) : null}

      {phase === 'confirm' ? (
        <Box flexDirection="column">
          {tweakMode ? (
            <Box flexDirection="row" gap={1}>
              <Text color={TONE.warn}>微调描述:</Text>
              <Text color={FG.body}>{tweakText || ' '}</Text>
              <Text color={TONE.brand}>_</Text>
            </Box>
          ) : (
            <>
              <Text color={FG.sub}>喜欢这个风格吗？</Text>
              <Box flexDirection="row" gap={2}>
                <Text color={TONE.ok}>{GLYPH.ok} y 用这个</Text>
                <Text color={TONE.warn}>{GLYPH.warn} n 换一个</Text>
                <Text color={TONE.info}>t 微调</Text>
              </Box>
            </>
          )}
        </Box>
      ) : null}

      {phase === 'done' ? (
        <Text color={TONE.ok}>{GLYPH.ok} 风格已确认，开始生成代码</Text>
      ) : null}
    </Card>
  );
}
