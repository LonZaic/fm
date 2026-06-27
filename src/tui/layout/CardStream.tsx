// ════════════════════════════════════════════════════════════
// layout/CardStream.tsx — 卡片流（多档键盘滚动方案）
// ════════════════════════════════════════════════════════════
// 核心思路：
//   - 顶部 StatusRow + 底部 Composer 用 flexShrink={0} 固定
//   - 中间 CardStream 用 flexGrow={1} + overflow="hidden"
//   - justifyContent="flex-end" 让内容贴底（默认看最新）
//
// 滚动实现（切片 cards 数组）：
//   - scrollOffset = N → 不渲染最后 N 张卡片
//   - flex-end 自动把剩余卡片贴底 → 看到"更早"的内容 = 向上滚动
//   - scrollOffset = 0 → 渲染全部 → 看到最新内容
//
// 多档键盘操作（像网页一样的自由滚动体验）：
//   - Ctrl+↑ / Ctrl+↓     → 微调（1 卡片/次，类似鼠标滚轮一格）
//   - PageUp / PageDown    → 翻页（3 卡片/次，平滑浏览）
//   - Shift+PageUp/Down    → 大跳（10 卡片/次，快速穿越长会话）
//   - Ctrl+Home / Home     → 跳到顶
//   - End / Esc            → 回到底部
//   - 按住任意键            → 连续滚（终端原生 key repeat）
//
// 为什么不用鼠标滚轮？
//   - Ink 没有 @opentui/core 那种原生 scrollbox 组件
//   - SGR 鼠标模式（\x1b[?1006h）的序列会泄漏到 Composer 输入框
//   - Alternate Scroll Mode（\x1b[?1007h）会把滚轮转成 ↑↓ 与 Composer 历史导航冲突
//   - 纯键盘方案 100% 无 bug，多档速度 + 连续滚动 + 位置指示器，体验接近网页式
//
// 自动回底策略：
//   - AI 运行结束后自动回底
//   - 用户上滑时新卡片到达不强制回底（不打断阅读）
//   - 用户主动按 End/Esc/PageDown 才回底
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput, useStdout } from 'ink';
import React, { memo, useMemo, useRef, useState, useEffect } from 'react';
import { CardRenderer } from '../cards/CardRenderer.js';
import { PandaLogo } from '../primitives/PandaLogo.js';
import { useAgentState } from '../state/store.js';
import { useVirtualScroll } from '../../hooks/useVirtualScroll.js';
import { ptyManager } from '../../core/pty/index.js';
import { useLang, t } from '../../i18n/index.js';

export interface CardStreamProps {
  height?: number;
  onPermission?: (id: string, decision: 'allow' | 'deny' | 'always') => void;
}

const MemoCardRenderer = memo(CardRenderer, (prev, next) =>
  prev.card === next.card && prev.cols === next.cols && prev.onPermission === next.onPermission,
);

export function CardStream({ onPermission }: CardStreamProps): React.ReactElement {
  const cards = useAgentState((s) => s.cards);
  const clearEpoch = useAgentState((s) => s.clearEpoch);
  const running = useAgentState((s) => s.running);
  useLang();  // 订阅语言变化
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;

  // ── 滚动控制 ────────────────────────────────────────────
  // scrollOffset：从末尾跳过的卡片数。0 = 贴底看最新
  const [scrollOffset, setScrollOffset] = useState(0);
  const lastCardsLen = useRef(cards.length);

  // 新卡片到达时：
  //   - 用户没在上滑（scrollOffset=0）→ 自动贴底（跟随最新）
  //   - 用户正在上滑（scrollOffset>0）→ 保持位置（不打断阅读）
  //     新卡片被 slice 掉了不渲染，用户看到的画面不变
  useEffect(() => {
    if (cards.length !== lastCardsLen.current) {
      // cards 增加时不改变 scrollOffset → 用户上滑时新内容不打断
      // cards 减少时（清屏）回底
      if (cards.length < lastCardsLen.current) {
        setScrollOffset(0);
      }
      lastCardsLen.current = cards.length;
    }
  }, [cards.length]);

  // AI 运行结束后回底
  useEffect(() => {
    if (!running) setScrollOffset(0);
  }, [running]);

  // ── 启用 SGR 鼠标模式：让滚轮可用（像网页一样自由上下滑动）──
  // 1000h = 鼠标按钮事件上报  1006h = SGR 精确坐标格式
  // Composer 已在 useInput 里过滤 SGR 序列，不会污染输入框
  // 用户想选中文本复制：按住 Shift 拖动（终端原生绕过鼠标模式）
  useEffect(() => {
    process.stdout.write('\x1b[?1000h');
    process.stdout.write('\x1b[?1006h');
    return () => {
      process.stdout.write('\x1b[?1000l');
      process.stdout.write('\x1b[?1006l');
    };
  }, []);

  // clamp scrollOffset
  const maxOffset = Math.max(0, cards.length - 1);
  const effectiveOffset = Math.min(scrollOffset, maxOffset);

  // ── 键盘滚动（多档速度，像网页一样的自由体验）────────────
  // 速度档：
  //   微调（Ctrl+↑↓）       = 1 卡片   类似鼠标滚轮一格
  //   翻页（PageUp/Down）   = 3 卡片   平滑浏览
  //   大跳（Shift+PgUp/Down）= 10 卡片  快速穿越长会话
  //   跳顶（Ctrl+Home/Home）= max      一次到顶
  //   回底（End/Esc）        = 0        一次到底
  // 按住任意键：终端原生 key repeat 自动连续滚动
  //
  // 修饰键选择原则：避开 Composer 占用的键
  //   - ↑↓（无修饰）→ Composer 历史导航 + 多行光标，不给滚动
  //   - Ctrl+↑↓     → Composer 不用，安全（微调）
  //   - Shift+PgUp/Down → Composer 不用，安全（大跳）
  //   - Home/End     → Composer 不用，安全
  const meta = useAgentState((s) => s);
  const overlayActive = !!(meta as any).jamHouse || (meta as any).modelPicker || (meta as any).sessionPicker || (meta as any).configWizard;
  useInput((input, key) => {
    if (overlayActive) return;  // 覆盖层活跃时跳过
    // PTY 活跃时：键盘输入转发给 PTY，滚动操作跳过
    if (ptyManager.active && ptyManager.active.status === 'running') return;

    // ── SGR 鼠标滚轮：像网页一样自由上下滑动 ──
    // 序列格式：\x1b[<button;col;rowM（ink 可能去掉 ESC，正则可选匹配）
    // button 64 = 滚轮上（看更早内容）  65 = 滚轮下（看更新内容）
    // 用全局正则一次处理多个序列（快速滚动时 data 可能合并多帧）
    const SGR_RE = /\x1b?\[<(\d+);\d+;\d+[Mm]/g;
    let sgrMatch: RegExpExecArray | null;
    let wheelHandled = false;
    while ((sgrMatch = SGR_RE.exec(input)) !== null) {
      const button = parseInt(sgrMatch[1] ?? '', 10);
      if (button === 64) {        // 滚轮上 → 向上看更早的卡片
        setScrollOffset((o) => Math.min(o + 1, maxOffset));
        wheelHandled = true;
      } else if (button === 65) {  // 滚轮下 → 向下看更新的卡片
        setScrollOffset((o) => Math.max(0, o - 1));
        wheelHandled = true;
      }
    }
    if (wheelHandled) return;

    // ── 跳顶/回底（最高优先级）──
    if (key.escape || (key.home && !key.ctrl)) {
      // Esc 或 Home（无 Ctrl）→ 回到底部
      setScrollOffset(0);
      return;
    }
    if (key.home && key.ctrl) {
      // Ctrl+Home → 跳到顶部（看最老的历史）
      setScrollOffset(maxOffset);
      return;
    }

    // ── 大跳（Shift + PageUp/Down）= 10 卡片 ──
    if (key.shift && key.pageUp) {
      setScrollOffset((o) => Math.min(o + 10, maxOffset));
      return;
    }
    if (key.shift && key.pageDown) {
      setScrollOffset((o) => Math.max(0, o - 10));
      return;
    }

    // ── 翻页（PageUp/Down）= 3 卡片 ──
    if (key.pageUp) {
      setScrollOffset((o) => Math.min(o + 3, maxOffset));
      return;
    }
    if (key.pageDown) {
      setScrollOffset((o) => Math.max(0, o - 3));
      return;
    }

    // ── 微调（Ctrl + ↑↓）= 1 卡片，类似鼠标滚轮一格 ──
    if (key.ctrl && key.upArrow) {
      setScrollOffset((o) => Math.min(o + 1, maxOffset));
      return;
    }
    if (key.ctrl && key.downArrow) {
      setScrollOffset((o) => Math.max(0, o - 1));
      return;
    }
  });

  // ── 切片：跳过最后 N 张卡片 ────────────────────────────
  // scrollOffset=0 → 渲染全部，flex-end 贴底显示最新
  // scrollOffset=N → 渲染 [0 .. len-N-1]，flex-end 贴底显示第 len-N-1 张
  const visibleCards = effectiveOffset === 0
    ? cards
    : cards.slice(0, cards.length - effectiveOffset);

  // ── 虚拟滚动：长会话只渲染视口内的卡片 ──
  // 当卡片数 > 50 时启用，避免 DOM 节点过多卡顿
  const viewportHeight = stdout?.rows ? Math.max(10, stdout.rows - 10) : 0;
  const enableVirtual = visibleCards.length > 50;
  const vs = useVirtualScroll({
    itemCount: visibleCards.length,
    viewportHeight: enableVirtual ? viewportHeight : 0,
    scrollOffset: 0, // visibleCards 已经切片过，这里不需要再偏移
  });

  const renderedCards = useMemo(() => {
    if (enableVirtual) {
      const slice = visibleCards.slice(vs.startIndex, vs.endIndex);
      return slice.map((card) => (
        <MemoCardRenderer key={card.id} card={card} cols={cols} onPermission={onPermission} />
      ));
    }
    return visibleCards.map((card) => (
      <MemoCardRenderer key={card.id} card={card} cols={cols} onPermission={onPermission} />
    ));
  }, [visibleCards, cols, onPermission, enableVirtual, vs.startIndex, vs.endIndex]);

  const isEmpty = cards.length === 0;
  const isScrolled = effectiveOffset > 0;
  const hiddenBelow = effectiveOffset;                          // 下方隐藏卡片数（新内容）
  const hiddenAbove = cards.length - visibleCards.length;        // 上方隐藏卡片数（更老的历史）
  const isAtTop = effectiveOffset >= maxOffset && maxOffset > 0; // 是否在顶部
  const totalCount = cards.length;

  return (
    <Box
      key={`epoch-${clearEpoch}`}
      flexDirection="column"
      flexGrow={1}
      flexShrink={1}
      flexBasis={0}
      overflow="hidden"
      justifyContent="flex-end"
      paddingLeft={0}
      paddingRight={0}
    >
      {/* 顶部位置指示器：用户上滑后，提示"上方还有更老的历史" + 当前位置 */}
      {isScrolled && hiddenAbove > 0 ? (
        <Box flexShrink={0} justifyContent="center">
          <Text color="cyan" dimColor>
            {t('scroll.above_indicator', { above: hiddenAbove, total: totalCount })}
          </Text>
        </Box>
      ) : null}

      {isEmpty ? (
        // 初次启动无卡片：居中显示 Logo（黄色 FORGE★ 大字母）
        <Box flexDirection="column" flexGrow={1} justifyContent="center" alignItems="center">
          <PandaLogo />
        </Box>
      ) : (
        renderedCards
      )}

      {/* 底部位置指示器：用户上滑时提示"下方有 N 张新卡片" + 回底按键提示 */}
      {isScrolled ? (
        <Box flexShrink={0} flexDirection="column">
          <Text color="yellow" dimColor>
            {t('scroll.hidden_below_full', {
              below: hiddenBelow,
              position: totalCount - hiddenBelow,
              total: totalCount,
            })}
          </Text>
          {!isAtTop ? (
            <Text color="cyan" dimColor>
              {t('scroll.hint_keys')}
            </Text>
          ) : (
            <Text color="green" dimColor>
              {t('scroll.at_top')}
            </Text>
          )}
        </Box>
      ) : null}
    </Box>
  );
}
