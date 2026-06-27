// ════════════════════════════════════════════════════════════
// hooks/useMemoryUsage.ts — Node 进程内存监控
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useMemoryUsage，简化版。
// 每 10s 轮询 process.memoryUsage()，超过阈值返回状态。
// 正常时返回 null（不触发 StatusRow 重渲染），告警时返回对象。
//
// 阈值（学 ccm2）：
//   - 1.5GB → high（黄色提示）
//   - 2.5GB → critical（红色警告，建议重启会话）
//
// 长会话/大文件/多 MCP 子进程容易内存膨胀，提前告警防崩。
// ════════════════════════════════════════════════════════════
import { useState, useEffect } from 'react';

export type MemoryStatus = 'normal' | 'high' | 'critical';

export interface MemoryInfo {
  heapUsed: number;        // bytes
  status: MemoryStatus;
  heapMb: number;          // MB，UI 显示用
}

const HIGH_THRESHOLD = 1.5 * 1024 * 1024 * 1024;     // 1.5GB
const CRITICAL_THRESHOLD = 2.5 * 1024 * 1024 * 1024; // 2.5GB
const POLL_INTERVAL_MS = 10_000;

/**
 * 监控 Node.js 堆内存。正常时返回 null，超阈值返回 MemoryInfo。
 * 设计：状态归 normal 时返回 null（不触发渲染），99% 用户感知不到。
 */
export function useMemoryUsage(): MemoryInfo | null {
  const [info, setInfo] = useState<MemoryInfo | null>(null);

  useEffect(() => {
    let cancelled = false;

    const check = () => {
      if (cancelled) return;
      const heapUsed = process.memoryUsage().heapUsed;
      const status: MemoryStatus =
        heapUsed >= CRITICAL_THRESHOLD ? 'critical'
        : heapUsed >= HIGH_THRESHOLD ? 'high'
        : 'normal';

      setInfo((prev) => {
        // normal → 返回 null（不渲染），避免每 10s 全树 re-render
        if (status === 'normal') return prev === null ? prev : null;
        return {
          heapUsed,
          status,
          heapMb: Math.round(heapUsed / 1024 / 1024),
        };
      });
    };

    // 首次立即检查（不等 10s）
    check();
    const id = setInterval(check, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  return info;
}
