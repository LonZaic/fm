// ════════════════════════════════════════════════════════════
// hooks/useElapsedTime.ts — 任务计时器
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useElapsedTime，简化版。
// 用 useSyncExternalStore + setInterval，避免每秒触发组件 re-render
// 整棵子树（只有订阅了这个 hook 的组件才更新）。
//
// 用法：
//   const elapsed = useElapsedTime(taskStartRef.current, running);
//   // → "1m 23s" / "12s" / "1h 05m"
//
// 设计要点：
//   - running=false 时停止定时器（省 CPU）
//   - endTime 给定则冻结（看 30 分钟前的任务不会显示 32m）
//   - useSyncExternalStore 保证快照一致性，避免 tearing
// ════════════════════════════════════════════════════════════
import { useCallback, useSyncExternalStore } from 'react';

/** 格式化时长为人类可读：12s / 1m 23s / 1h 05m / 2h 30m */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (totalMin < 60) return `${totalMin}m ${String(sec).padStart(2, '0')}s`;
  const hr = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return `${hr}h ${String(min).padStart(2, '0')}m`;
}

/**
 * @param startTime 开始时间戳（ms）。0 或负数表示未开始，返回 '--'
 * @param isRunning 是否正在跑（true 才启动定时器）
 * @param ms        定时器间隔（默认 1000ms）
 * @param endTime   结束时间戳，给定则冻结显示
 */
export function useElapsedTime(
  startTime: number,
  isRunning: boolean,
  ms: number = 1000,
  endTime?: number,
): string {
  // 订阅函数：running 时启动 interval，每次 tick 通知 React
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!isRunning || !startTime) return () => {};
      const interval = setInterval(notify, ms);
      return () => clearInterval(interval);
    },
    [isRunning, ms, startTime],
  );

  // 快照函数：返回当前应显示的字符串
  const getSnapshot = useCallback(() => {
    if (!startTime) return '--';
    const end = endTime ?? Date.now();
    return formatDuration(end - startTime);
  }, [startTime, endTime]);

  // getServerSnapshot：SSR/首次渲染用（无 interval，返回初始值）
  const getServerSnapshot = useCallback(() => {
    if (!startTime) return '--';
    return formatDuration((endTime ?? Date.now()) - startTime);
  }, [startTime, endTime]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
