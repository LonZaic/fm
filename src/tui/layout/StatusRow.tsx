// ════════════════════════════════════════════════════════════
// layout/StatusRow.tsx — 顶部状态栏
// ════════════════════════════════════════════════════════════
// 用户需求：旋转动画放开头（不是开机动画，是 running 状态行开头）
// 设计：Spinner 永远在最左边第一位，状态文字紧跟其后
//       这样用户一眼就看到"在转 = 在工作"
// ════════════════════════════════════════════════════════════
import { Box, Text, useStdout } from 'ink';
import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../state/store.js';
import { Spinner } from '../primitives/Spinner.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { formatBalance } from '../../services/deepseek.js';
import { useLang, t } from '../../i18n/index.js';
import { useElapsedTime } from '../../hooks/useElapsedTime.js';
import { useMemoryUsage } from '../../hooks/useMemoryUsage.js';
import { useTurnDiffs, formatTurnDiffSummary } from '../../hooks/useTurnDiffs.js';

export function StatusRow(): React.ReactElement {
  const { state } = useStore();
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;
  useLang();  // 订阅语言变化，切换时重渲染

  // ── 任务计时器 + 内存监控 + 本轮 diff（新 hooks）──
  // taskStartRef：running 跳 true 时记下时间戳，false 时清零
  const taskStartRef = useRef<number>(0);
  useEffect(() => {
    if (state.running && taskStartRef.current === 0) {
      taskStartRef.current = Date.now();
    } else if (!state.running) {
      taskStartRef.current = 0;
    }
  }, [state.running]);
  const elapsed = useElapsedTime(taskStartRef.current, state.running);
  const memInfo = useMemoryUsage();
  const turnDiff = useTurnDiffs(state.cards);
  const turnDiffText = formatTurnDiffSummary(turnDiff);

  const sessionCost = state.sessionCost || 0;
  const turnCost = state.turnCost || 0;
  const balance = state.balance;
  const balanceLoading = state.balanceLoading;
  const cacheHit = state.cacheHit || 0;
  const contextUsage = state.contextUsage || 0;
  const contextRound = state.contextRound || 0;
  const running = state.running;
  const relaying = (state as any).relaying;

  // Wi-Fi 遥控器连接状态
  const controllerConnecting = (state as any).controllerConnecting;
  const controllerConnected = (state as any).controllerConnected;
  const [wifiFrame, setWifiFrame] = useState(0);
  useEffect(() => {
    if (!controllerConnecting || controllerConnected) return;
    const id = setInterval(() => setWifiFrame(f => (f + 1) % 4), 350);
    return () => clearInterval(id);
  }, [controllerConnecting, controllerConnected]);

  // 上下文条进度（0..1）
  const ctxBarLen = 12;
  const ctxFilled = Math.round((contextUsage / 100) * ctxBarLen);
  const ctxBar = '█'.repeat(ctxFilled) + '░'.repeat(ctxBarLen - ctxFilled);

  // 余额显示
  const balanceText = balanceLoading
    ? '…'
    : balance != null
    ? formatBalance(balance)
    : 'N/A';

  // 状态指示：工作中=主色蓝（中性，不再黄）/ 接力中=蓝 / 就绪=绿
  // 用户要求：去掉黄色泛滥，running 不应该是警告色
  const statusLabel = relaying ? t('status.relaying') : running ? t('status.running') : t('status.ready');
  const statusColor = relaying ? TONE.brand : running ? TONE.brand : TONE.ok;

  // 模型名（含工作流/Plus 标记）拼成一段文字，用于居中显示
  const modelLabel = state.model || 'deepseek-v4-pro';
  const wfLevel = (state as any).workflowLevel ?? 1;
  const wfTag = wfLevel > 1
    ? ` · WF:${wfLevel === 2 ? 'Pro' : wfLevel === 3 ? 'Veteran' : 'Rookie'}`
    : '';
  const plusTag = state.plusMode ? ' · PLUS' : '';
  const centerText = `${modelLabel}${wfTag}${plusTag}`;

  return (
    <Box flexDirection="column" flexShrink={0}>
      {/* ═══ 单行状态栏：左=状态/上下文，中=模型名居中，右=成本/余额 ═══ */}
      <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0} paddingX={1}>
        {/* 左侧：旋转动画 + 状态 */}
        {running || relaying ? (
          <Spinner label={statusLabel} color={statusColor} />
        ) : (
          <>
            <Text color={statusColor}>{statusLabel}</Text>
          </>
        )}

        {/* Wi-Fi 遥控器连接指示器 */}
        {controllerConnected ? (
          <>
            <Text color={FG.faint}>│</Text>
            <Text color={TONE.ok}>✓CTRL</Text>
          </>
        ) : controllerConnecting ? (
          <>
            <Text color={FG.faint}>│</Text>
            <Text color={TONE.brand} bold>
              {['▁    ', '▁▃   ', '▁▃▅  ', '▁▃▅▇ '][wifiFrame]}
            </Text>
          </>
        ) : null}

        <Text color={FG.faint}>│</Text>

        {/* 上下文条 + 百分比 */}
        <Text color={FG.meta}>{t('status.context')}</Text>
        <Text color={contextUsage > 80 ? TONE.warn : FG.body}>{ctxBar}</Text>
        <Text color={FG.meta}>{Math.round(contextUsage)}%</Text>

        <Text color={FG.faint}>│</Text>

        {/* 缓存命中 */}
        <Text color={FG.meta}>{t('status.cache')}</Text>
        <Text color={cacheHit > 0.5 ? TONE.ok : FG.body}>{Math.round(cacheHit * 100)}%</Text>

        <Text color={FG.faint}>│</Text>

        {/* 轮次 */}
        <Text color={FG.meta}>{t('status.round')}</Text>
        <Text color={FG.body}>{contextRound}</Text>

        {/* 计时器：running 时显示已用时 */}
        {state.running && elapsed !== '--' ? (
          <>
            <Text color={FG.faint}>│</Text>
            <Text color={FG.meta}>⏱</Text>
            <Text color={TONE.brand}>{elapsed}</Text>
          </>
        ) : null}

        {/* 本轮 diff */}
        {turnDiffText ? (
          <>
            <Text color={FG.faint}>│</Text>
            <Text color={TONE.ok}>{turnDiffText.split(' ')[0] ?? ''}</Text>
            {turnDiffText.includes('-') ? (
              <Text color={TONE.warn}>{turnDiffText.split(' ')[1] ?? ''}</Text>
            ) : null}
            {turnDiffText.includes('files') ? (
              <Text color={FG.meta}> · {turnDiffText.split(' · ')[1] ?? ''}</Text>
            ) : null}
          </>
        ) : null}

        {/* 内存告警 */}
        {memInfo ? (
          <>
            <Text color={FG.faint}>│</Text>
            <Text color={memInfo.status === 'critical' ? TONE.warn : TONE.brand} bold>
              {memInfo.status === 'critical' ? '⚠' : 'ℹ'} {memInfo.heapMb}MB
            </Text>
          </>
        ) : null}

        {/* ═══ 中间弹性空间 + 模型名居中 ═══ */}
        <Box flexGrow={1} justifyContent="center">
          <Text color={TONE.brand} bold>{centerText}</Text>
        </Box>

        {/* ═══ 右侧弹性空间（让模型名真正居中）═══ */}
        <Box flexGrow={1} />

        {/* 余额 */}
        <Text color={FG.meta}>{t('status.balance')}</Text>
        <Text color={balance != null && balance < 1 ? TONE.warn : TONE.ok} bold>
          {balanceText}
        </Text>

        <Text color={FG.faint}>│</Text>

        {/* 本轮成本 */}
        <Text color={FG.meta}>{t('status.this_turn')}</Text>
        <Text color={FG.body}>¥{turnCost.toFixed(4)}</Text>

        <Text color={FG.faint}>│</Text>

        {/* 会话成本 */}
        <Text color={FG.meta}>{t('status.session')}</Text>
        <Text color={FG.body}>¥{sessionCost.toFixed(4)}</Text>
      </Box>

      {/* 分隔线（拉满终端宽度） */}
      <Text color={FG.faint}>{'─'.repeat(cols)}</Text>
    </Box>
  );
}
