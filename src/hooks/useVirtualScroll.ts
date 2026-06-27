// ════════════════════════════════════════════════════════════
// hooks/useVirtualScroll.ts — 卡片流虚拟滚动
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useVirtualScroll，适配 fm-cli 的切片滚动方案。
//
// fm-cli 现状（CardStream.tsx）：
//   - 用 slice(cards, 0, len-offset) + flex-end 实现滚动
//   - 全量渲染所有可见卡片 → 长会话（>200 张卡片）卡顿
//
// 改进：
//   1. 估算卡片高度，只渲染视口 + overscan 范围内的卡片
//   2. 用 spacer 占位未渲染的部分，保持 flex-end 贴底效果
//   3. 与现有 scrollOffset 方案兼容（向上滚动 = 看 history）
//
// 设计权衡：
//   - Ink 没有 DOM 测量 API，无法精确测卡片真实高度
//   - 用"估算高度 × 卡片数"算 spacer，渲染后由 flex-end 自动对齐
//   - overscan 给足（80 行）防止滚动时白屏
//
// 用法：
//   const vs = useVirtualScroll({
//     itemCount: cards.length,
//     viewportHeight: cardStreamHeight,
//     scrollOffset,
//   });
//   // vs.startIndex: number  —— 渲染起始
//   // vs.endIndex: number    —— 渲染结束（不含）
//   // vs.topSpacer: number   —— 顶部占位高度（行）
//   // vs.bottomSpacer: number—— 底部占位高度（行）
// ════════════════════════════════════════════════════════════
import { useMemo, useRef, useState, useCallback, useEffect } from 'react';

const DEFAULT_ESTIMATE = 3;        // 未测量卡片的估算高度（行）
const OVERSCAN_ROWS = 80;          // 视口上下多渲染的行数
const COLD_START_COUNT = 30;       // viewportHeight=0 时的渲染数
const MAX_MOUNTED_ITEMS = 300;     // 最多挂载卡片数

export interface UseVirtualScrollProps {
  /** 总卡片数 */
  itemCount: number;
  /** 视口高度（行数），0 = 未知 */
  viewportHeight: number;
  /** 当前滚动偏移（从末尾跳过的卡片数，0 = 贴底） */
  scrollOffset: number;
}

export interface UseVirtualScrollResult {
  /** 渲染范围起始索引（含） */
  startIndex: number;
  /** 渲染范围结束索引（不含） */
  endIndex: number;
  /** 顶部占位行数（用 <Box height={n}> 占位） */
  topSpacer: number;
  /** 底部占位行数 */
  bottomSpacer: number;
  /**
   * 卡片渲染后报告实际高度，用于下次更精准估算
   * @param index 卡片索引
   * @param height 实际高度（行）
   */
  measureItem: (index: number, height: number) => void;
}

export function useVirtualScroll({
  itemCount,
  viewportHeight,
  scrollOffset,
}: UseVirtualScrollProps): UseVirtualScrollResult {
  // 实测高度缓存：index → 行数
  const measuredHeightsRef = useRef<Map<number, number>>(new Map());
  const [, forceTick] = useState(0);

  /** 获取某卡片的高度（实测优先，否则估算） */
  const getItemHeight = useCallback((index: number): number => {
    return measuredHeightsRef.current.get(index) ?? DEFAULT_ESTIMATE;
  }, []);

  const measureItem = useCallback((index: number, height: number) => {
    const prev = measuredHeightsRef.current.get(index);
    if (prev === height) return;  // 没变化，不触发重渲染
    measuredHeightsRef.current.set(index, height);
    forceTick((t) => t + 1);
  }, []);

  // 计算渲染范围（每次 props 或测量变化都重算）
  const range = useMemo(() => {
    if (itemCount === 0) {
      return { startIndex: 0, endIndex: 0, topSpacer: 0, bottomSpacer: 0 };
    }

    // scrollOffset=0 贴底：渲染最后 N 张
    // scrollOffset=N 上滑：渲染 [0 .. len-N-1] 的尾部
    const effectiveLen = Math.max(0, itemCount - scrollOffset);

    // 冷启动：viewport 未知，渲染尾部 COLD_START_COUNT 张
    if (viewportHeight === 0) {
      const start = Math.max(0, effectiveLen - COLD_START_COUNT);
      return {
        startIndex: start,
        endIndex: effectiveLen,
        topSpacer: 0,
        bottomSpacer: 0,
      };
    }

    // 从尾部往前累加高度，直到填满 viewport + overscan
    const targetHeight = viewportHeight + OVERSCAN_ROWS * 2;
    let accumulated = 0;
    let endIdx = effectiveLen;
    let startIdx = effectiveLen;

    // 从末尾往前扫
    for (let i = effectiveLen - 1; i >= 0 && accumulated < targetHeight; i--) {
      accumulated += getItemHeight(i);
      startIdx = i;
    }

    // 限制最大挂载数
    if (endIdx - startIdx > MAX_MOUNTED_ITEMS) {
      startIdx = endIdx - MAX_MOUNTED_ITEMS;
    }

    // 顶部 spacer：未渲染的卡片占用空间，保持视觉位置
    // 用估算高度累加（不必精确，flex-end 会自动对齐）
    let topSpacer = 0;
    for (let i = 0; i < startIdx; i++) {
      topSpacer += getItemHeight(i);
    }

    // 底部 spacer：scrollOffset 跳过的部分
    let bottomSpacer = 0;
    for (let i = effectiveLen; i < itemCount; i++) {
      bottomSpacer += getItemHeight(i);
    }

    return { startIndex: startIdx, endIndex: endIdx, topSpacer, bottomSpacer };
  }, [itemCount, viewportHeight, scrollOffset, getItemHeight]);

  return {
    startIndex: range.startIndex,
    endIndex: range.endIndex,
    topSpacer: range.topSpacer,
    bottomSpacer: range.bottomSpacer,
    measureItem,
  };
}
