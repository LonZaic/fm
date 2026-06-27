// ════════════════════════════════════════════════════════════
// primitives/Spinner.tsx — 加载动画（波浪 + 动态省略号）
// ════════════════════════════════════════════════════════════
import { Text } from 'ink';
import React, { useEffect, useState } from 'react';
import { GLYPH, TONE } from '../theme/tokens.js';

export interface SpinnerProps {
  label?: string;
  color?: string;
}

// 更明显的波浪动画帧
const WAVE_FRAMES = ['⠁', '⠃', '⠇', '⠧', '⠷', '⠿', '⠾', '⠼', '⠸', '⠰'];
const DOT_FRAMES = ['   ', '.  ', '.. ', '...'];

export function Spinner({ label, color }: SpinnerProps): React.ReactElement {
  const [frame, setFrame] = useState(0);
  const [dotFrame, setDotFrame] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setFrame((f) => (f + 1) % WAVE_FRAMES.length), 60);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const id = setInterval(() => setDotFrame((f) => (f + 1) % DOT_FRAMES.length), 400);
    return () => clearInterval(id);
  }, []);
  return (
    <>
      <Text color={color ?? TONE.brand}>{WAVE_FRAMES[frame]}</Text>
      {label ? <Text color={color ?? TONE.brand} bold> {label}</Text> : null}
      {label ? <Text color={color ?? TONE.brand}>{DOT_FRAMES[dotFrame]}</Text> : null}
    </>
  );
}
