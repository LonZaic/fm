// ════════════════════════════════════════════════════════════
// hooks/useCanUseTool.ts — 工具调用权限 hook
// ════════════════════════════════════════════════════════════
// 学自 ccm2 useCanUseTool，适配 fm-cli 架构。
//
// 把现有 permissionStore.ts + safety.ts + PermissionCard 流程 hook 化，
// 让权限决策变成响应式、可观测、可队列化。
//
// 设计：
//   1. 三层决策：always-allow（持久化）→ readonly 模式 → ask 用户
//   2. 决策结果缓存到 permissionStore（"永久允许"时持久化到 ~/.fm/）
//   3. 队列化：多个工具调用同时请求权限时排队，避免 UI 错乱
//   4. 集成 safety.ts：危险命令自动升级到 ask
//
// 用法：
//   const perm = useCanUseTool({ store });
//   // perm.requestPermission(toolCall): Promise<boolean>
//   // perm.decide(cardId, 'allow' | 'deny' | 'always'): void
//   // perm.pendingQueue: PendingPermission[]
//   // perm.allowAllMode: boolean
//   // perm.setAllowAllMode(b): void
// ════════════════════════════════════════════════════════════
import { useCallback, useRef, useState } from 'react';
import { isAlwaysAllowed, grantAlwaysAllow } from '../services/permissionStore.js';
import { isReadonlyMode, scanCommandRisk } from '../core/tools/safety.js';
import type { ToolCall } from '../core/types.ts';
import type { StoreApi } from '../tui/state/store.js';

export type PermissionDecision = 'allow' | 'deny' | 'always';

export interface PendingPermission {
  cardId: string;
  toolCall: ToolCall;
  resolve: (ok: boolean) => void;
  /** 简短描述，供 UI 显示 */
  summary: string;
  /** 风险等级（从 safety.ts 推导） */
  riskLevel: 'safe' | 'warn' | 'dangerous';
  /** 风险原因 */
  riskReason?: string;
}

export interface UseCanUseToolProps {
  store: StoreApi;
}

export interface UseCanUseToolResult {
  /** 当前等待中的权限请求队列 */
  pendingQueue: PendingPermission[];
  /** 全局允许模式（/allowall 命令切换） */
  allowAllMode: boolean;
  /** 切换全局允许模式 */
  setAllowAllMode: (b: boolean) => void;
  /**
   * 请求工具调用权限
   * @returns true=允许执行，false=拒绝
   */
  requestPermission: (toolCall: ToolCall) => Promise<boolean>;
  /**
   * 处理用户决定（来自 PermissionCard 的按钮点击）
   * @param cardId   权限卡片 ID
   * @param decision 用户决定
   */
  decide: (cardId: string, decision: PermissionDecision) => void;
}

/** 生成工具调用的简短描述（迁移自 App.tsx formatToolSummary） */
function formatToolSummary(tc: ToolCall): string {
  const args = tc.args || {};
  switch (tc.name) {
    case 'write_file':
    case 'edit_file':
    case 'create_file':
      return `写入 ${args.path || args.file || ''}`;
    case 'read_file':
      return `读取 ${args.path || args.file || ''}`;
    case 'run_command':
    case 'bash':
      return `执行 ${args.command || ''}`;
    case 'search':
      return `搜索 ${args.query || args.pattern || ''}`;
    default:
      return tc.name;
  }
}

/** 从工具调用推导风险等级（复用 safety.ts） */
function deriveRisk(toolCall: ToolCall): { level: 'safe' | 'warn' | 'dangerous'; reason?: string } {
  // bash/run_command：扫描命令风险
  if (toolCall.name === 'bash' || toolCall.name === 'run_command') {
    const cmd = String(toolCall.args?.command ?? '');
    if (!cmd) return { level: 'safe' };
    const check = scanCommandRisk(cmd);
    return { level: check.level, reason: check.reason };
  }
  // 写文件类：safe（但有 readonly 模式拦截）
  if (['write_file', 'edit_file', 'create_file'].includes(toolCall.name)) {
    return { level: 'safe' };
  }
  return { level: 'safe' };
}

export function useCanUseTool({ store }: UseCanUseToolProps): UseCanUseToolResult {
  const [pendingQueue, setPendingQueue] = useState<PendingPermission[]>([]);
  const [allowAllMode, setAllowAllMode] = useState(false);
  // 用 ref 保存最新队列，避免闭包陈旧
  const queueRef = useRef<PendingPermission[]>([]);
  queueRef.current = pendingQueue;

  const requestPermission = useCallback(async (toolCall: ToolCall): Promise<boolean> => {
    // ── Layer 1: 全局允许模式（/allowall）──
    if (allowAllMode) return true;

    // ── Layer 2: 已永久允许 ──
    if (isAlwaysAllowed(toolCall.name)) return true;

    // ── Layer 3: 只读模式拦截写操作 ──
    if (isReadonlyMode()) {
      const writeTools = ['write_file', 'edit_file', 'create_file', 'bash', 'run_command'];
      if (writeTools.includes(toolCall.name)) {
        store.addSystemCard(`⛔ 只读模式：拦截写工具 ${toolCall.name}`, 'warn');
        return false;
      }
    }

    // ── Layer 4: 危险命令升级警告 ──
    const risk = deriveRisk(toolCall);
    if (risk.level === 'dangerous') {
      // 危险命令必须显式确认，不能自动放行
      store.addSystemCard(`⚠️ 危险命令检测：${risk.reason}`, 'warn');
    }

    // ── Layer 5: ask 用户（弹 PermissionCard）──
    const summary = formatToolSummary(toolCall);
    const cardId = store.addPermissionCard(toolCall.name, summary);

    return new Promise<boolean>((resolve) => {
      const pending: PendingPermission = {
        cardId,
        toolCall,
        resolve,
        summary,
        riskLevel: risk.level,
        riskReason: risk.reason,
      };
      setPendingQueue((q) => [...q, pending]);
    });
  }, [allowAllMode, store]);

  const decide = useCallback((cardId: string, decision: PermissionDecision) => {
    const queue = queueRef.current;
    const idx = queue.findIndex((p) => p.cardId === cardId);
    if (idx === -1) return;

    const pending = queue[idx]!;

    // always → 持久化到 ~/.fm/permissions.json
    if (decision === 'always') {
      grantAlwaysAllow(pending.toolCall.name);
    }

    // 更新卡片状态
    store.finishCard(cardId, {
      status: decision === 'allow' ? 'allowed' : decision === 'always' ? 'always' : 'denied',
    });

    // resolve Promise
    pending.resolve(decision !== 'deny');

    // 从队列移除
    setPendingQueue((q) => q.filter((p) => p.cardId !== cardId));
  }, [store]);

  return {
    pendingQueue,
    allowAllMode,
    setAllowAllMode,
    requestPermission,
    decide,
  };
}
