// ════════════════════════════════════════════════════════════
// tui/plugin/slots.tsx — TUI 插槽系统
// ════════════════════════════════════════════════════════════
// 借鉴 opencode packages/plugin/src/tui.ts 的 TuiSlotMap / TuiSlots 设计
//
// 设计：
//   1. SlotRegistry：全局注册中心，按 slot name 分组，priority 排序
//   2. <Slot name="footer" /> 组件：渲染该 slot 下所有注册
//   3. 三种 SlotMode：
//      - replace：高优先级覆盖低优先级（只剩最高优先级的渲染）
//      - stack：垂直堆叠（每个注册渲染一行）
//      - append：水平追加（一行内多个注册）
//   4. 错误隔离：单个插槽渲染失败不影响整体（用 ErrorBoundary 包裹）
//   5. Host slots（系统提供）：app_top/app_bottom/status_bar_right/footer/
//      prompt_left/prompt_right/sidebar_title/sidebar_content/sidebar_footer/
//      before_cards/after_cards
//   6. Custom slots：插件可注册自定义 slot，其他插件可注入
// ════════════════════════════════════════════════════════════
import React, { createContext, useContext, useMemo, useState, useEffect, useCallback } from 'react';
import { Box, Text } from 'ink';
import type {
  TuiSlotRegistration,
  TuiSlotRenderer,
  SlotMode,
} from '../../plugin/types.ts';
import { getPluginHost } from '../../plugin/host.ts';

// ─── SlotRegistry：监听 host 的 slot 注册 ─────────────────

interface SlotRegistryValue {
  /** 所有 slot 注册，按 slot name 分组 */
  registrationsBySlot: Map<string, Array<TuiSlotRegistration & { pluginId: string }>>;
  /** 强制刷新计数器（host 没有内置 React 订阅，用计数器触发重渲染）*/
  version: number;
  /** 刷新 */
  refresh: () => void;
}

const SlotRegistryContext = createContext<SlotRegistryValue | null>(null);

/** Slot 注册 Provider：放在 App 根，子组件用 useSlotRegistry 消费 */
export function SlotRegistryProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [version, setVersion] = useState(0);

  const refresh = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);

  // 订阅 plugin host 的事件（plugin 加载/卸载时刷新）
  useEffect(() => {
    const host = getPluginHost();
    const unsub = host.onEvent((event) => {
      if (event.type === 'plugin.added' || event.type === 'plugin.removed') {
        refresh();
      }
    });
    // 定时刷新（fallback，防止事件丢失）
    const timer = setInterval(refresh, 2000);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [refresh]);

  // 拉取所有 slot 注册，按 slot name 分组
  const registrationsBySlot = useMemo(() => {
    const host = getPluginHost();
    const all = host.getSlotRegistrations();
    const map = new Map<string, Array<TuiSlotRegistration & { pluginId: string }>>();
    for (const reg of all) {
      if (!reg.enabled) continue;
      if (!map.has(reg.slot)) map.set(reg.slot, []);
      map.get(reg.slot)!.push(reg);
    }
    // 每个 slot 内按 priority 降序
    for (const arr of map.values()) {
      arr.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const value: SlotRegistryValue = {
    registrationsBySlot,
    version,
    refresh,
  };

  return React.createElement(SlotRegistryContext.Provider, { value }, children);
}

/** 消费 Slot Registry */
export function useSlotRegistry(): SlotRegistryValue {
  const ctx = useContext(SlotRegistryContext);
  if (!ctx) {
    // 不在 Provider 内时返回空注册（避免崩溃）
    return {
      registrationsBySlot: new Map(),
      version: 0,
      refresh: () => {},
    };
  }
  return ctx;
}

// ─── Slot 错误边界 ──────────────────────────────────────────

interface SlotErrorBoundaryProps {
  pluginId: string;
  slot: string;
  children: React.ReactNode;
}

interface SlotErrorBoundaryState {
  error: Error | null;
}

class SlotErrorBoundary extends React.Component<SlotErrorBoundaryProps, SlotErrorBoundaryState> {
  state: SlotErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): SlotErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    process.stderr.write(
      `[plugin:${this.props.pluginId}] slot ${this.props.slot} 渲染失败: ${error.message}\n${info.componentStack ?? ''}\n`,
    );
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return React.createElement(
        Box,
        null,
        React.createElement(Text, { color: 'red', dimColor: true },
          `[plugin:${this.props.pluginId} ${this.props.slot} 渲染失败]`,
        ),
      );
    }
    return this.props.children;
  }
}

// ─── <Slot /> 组件 ──────────────────────────────────────────

export interface SlotProps {
  /** 插槽名（host slot 或 custom slot）*/
  name: string;
  /** 默认渲染模式（可被 registration 覆盖）*/
  defaultMode?: SlotMode;
  /** 默认内容（无注册时显示）*/
  fallback?: React.ReactNode;
  /** 传给所有 renderer 的额外 props */
  slotProps?: Record<string, unknown>;
}

/**
 * 渲染一个插槽
 * 按注册的 priority 降序、mode 决定布局
 */
export function Slot({ name, defaultMode = 'append', fallback, slotProps }: SlotProps): React.ReactElement | null {
  const { registrationsBySlot } = useSlotRegistry();
  const regs = registrationsBySlot.get(name) ?? [];

  if (regs.length === 0) {
    return fallback ? React.createElement(React.Fragment, null, fallback) : null;
  }

  // 决定 mode：所有注册都用同一 mode，以最高优先级注册的 mode 为准
  const mode = regs[0]!.mode ?? defaultMode;

  // 渲染单个注册（包错误边界）
  const renderItem = (reg: TuiSlotRegistration & { pluginId: string }): React.ReactElement => {
    const Renderer = reg.render as TuiSlotRenderer<any>;
    let element: React.ReactNode = null;
    try {
      element = Renderer(slotProps ?? {});
    } catch (e: any) {
      // 同步渲染错误，用 ErrorBoundary 兜底
      element = React.createElement(Text, { color: 'red' }, `渲染异常: ${e?.message || e}`);
    }
    return React.createElement(SlotErrorBoundary, {
      key: `${reg.pluginId}:${name}`,
      pluginId: reg.pluginId,
      slot: name,
      children: element as React.ReactNode,
    });
  };

  if (mode === 'replace') {
    // 只渲染最高优先级
    return renderItem(regs[0]!);
  }

  if (mode === 'stack') {
    // 垂直堆叠
    return React.createElement(
      Box,
      { flexDirection: 'column' },
      regs.map(renderItem),
    );
  }

  // append：水平追加
  return React.createElement(
    Box,
    { flexDirection: 'row' },
    regs.map(renderItem),
  );
}

// ─── 便捷的 host slot 组件 ──────────────────────────────────

/** App 顶部插槽（在 StatusRow 之上）*/
export function AppTopSlot(): React.ReactElement {
  return React.createElement(Slot, { name: 'app_top', defaultMode: 'stack' });
}

/** App 底部插槽（在最底）*/
export function AppBottomSlot(): React.ReactElement {
  return React.createElement(Slot, { name: 'app_bottom', defaultMode: 'stack' });
}

/** 状态栏右侧插槽（在 StatusRow 内余额之后）*/
export function StatusBarRightSlot(): React.ReactElement {
  return React.createElement(Slot, { name: 'status_bar_right', defaultMode: 'append' });
}

/** Footer 插槽（覆盖 TIP）*/
export function FooterSlot(): React.ReactElement | null {
  return React.createElement(Slot, {
    name: 'footer',
    defaultMode: 'replace',
    fallback: null,  // 默认无内容，由 FooterBar 原有逻辑兜底
  });
}

/** 输入框左侧装饰 */
export function PromptLeftSlot(): React.ReactElement | null {
  return React.createElement(Slot, { name: 'prompt_left', defaultMode: 'append' });
}

/** 输入框右侧装饰 */
export function PromptRightSlot(): React.ReactElement | null {
  return React.createElement(Slot, { name: 'prompt_right', defaultMode: 'append' });
}

/** Sidebar 标题 */
export function SidebarTitleSlot(props: { sessionId?: string; title?: string }): React.ReactElement | null {
  return React.createElement(Slot, {
    name: 'sidebar_title',
    defaultMode: 'replace',
    slotProps: props,
  });
}

/** Sidebar 内容 */
export function SidebarContentSlot(props: { sessionId?: string }): React.ReactElement | null {
  return React.createElement(Slot, {
    name: 'sidebar_content',
    defaultMode: 'stack',
    slotProps: props,
  });
}

/** Sidebar 底部 */
export function SidebarFooterSlot(props: { sessionId?: string }): React.ReactElement | null {
  return React.createElement(Slot, {
    name: 'sidebar_footer',
    defaultMode: 'stack',
    slotProps: props,
  });
}

/** 卡片流之前 */
export function BeforeCardsSlot(): React.ReactElement | null {
  return React.createElement(Slot, { name: 'before_cards', defaultMode: 'stack' });
}

/** 卡片流之后 */
export function AfterCardsSlot(): React.ReactElement | null {
  return React.createElement(Slot, { name: 'after_cards', defaultMode: 'stack' });
}

// ─── 插件用：注册 slot 的 hook ──────────────────────────────

/**
 * React hook：在插件 TUI 代码中注册 slot
 * 用法（在插件组件里）：
 *   useSlot('footer', () => <Text>Powered by MyPlugin</Text>, { mode: 'replace', priority: 10 })
 */
export function useSlot<Props extends object = {}>(
  slot: string,
  render: TuiSlotRenderer<Props>,
  options?: { priority?: number; mode?: SlotMode },
): void {
  const { refresh } = useSlotRegistry();

  useEffect(() => {
    const host = getPluginHost();
    // 通过 host API 注册（pluginId 由 host 注入，这里用临时 ID）
    // 注意：这个 hook 主要给"已经在 plugin 上下文内"的组件用
    // 真正的注册应该用 ctx.registerSlot()
    const regId = `tui-hook-${slot}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const registration: TuiSlotRegistration & { pluginId: string } = {
      pluginId: 'tui-hook',
      slot,
      render: render as TuiSlotRenderer,
      priority: options?.priority ?? 0,
      mode: options?.mode ?? 'append',
      enabled: true,
    };
    // 直接写入 host 的内部 map（通过 hack 方式，正式插件用 ctx.registerSlot）
    (host as any).registries.slots.set(regId, registration);
    refresh();

    return () => {
      (host as any).registries.slots.delete(regId);
      refresh();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot, options?.priority, options?.mode]);
}
