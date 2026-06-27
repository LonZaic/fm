// ════════════════════════════════════════════════════════════
// tui/plugin/SlotHost.tsx — 把插件插槽注入到 App
// ════════════════════════════════════════════════════════════
// 借鉴 opencode 的 SlotHost 设计：把 <Slot> 组件挂到 App 的指定位置
//
// 改造 App.tsx：
//   1. 在根包一层 <SlotRegistryProvider>（订阅 host 事件）
//   2. 在 StatusRow 之后插 <AppTopSlot />（可选）
//   3. 在 CardStream 之前插 <BeforeCardsSlot />
//   4. 在 CardStream 之后插 <AfterCardsSlot />
//   5. 在 FooterBar 位置用 <FooterSlot /> 包装（plugin 可替换 TIP）
//   6. 在 App 最底插 <AppBottomSlot />
//
// 不破坏现有功能：
//   - <FooterSlot fallback={null}> 默认无内容时返回 null，FooterBar 继续工作
//   - 当 plugin 注册了 footer slot 且 mode='replace' 时，plugin 内容覆盖 FooterBar
//   - 通过"FooterSlot 有内容则隐藏 FooterBar"的策略实现替换
// ════════════════════════════════════════════════════════════
import React from 'react';
import {
  SlotRegistryProvider,
  FooterSlot,
  AppTopSlot,
  AppBottomSlot,
  BeforeCardsSlot,
  AfterCardsSlot,
  useSlotRegistry,
} from './slots.tsx';

/** 包装组件：FooterSlot 有内容时隐藏原 FooterBar */
export function FooterArea({ original }: { original: React.ReactElement }): React.ReactElement {
  const { registrationsBySlot } = useSlotRegistry();
  const hasFooterPlugin = (registrationsBySlot.get('footer')?.length ?? 0) > 0;

  if (hasFooterPlugin) {
    // plugin 覆盖：只渲染 FooterSlot
    return React.createElement(React.Fragment, null, React.createElement(FooterSlot));
  }
  // 默认：渲染原 FooterBar
  return original;
}

/**
 * 用 SlotRegistryProvider 包装 App
 * 在 bin/fm.ts 入口或 App.tsx 根调用
 */
export function withPluginSlots<P extends object>(
  Component: React.ComponentType<P>,
): React.ComponentType<P> {
  return function PluginSlotWrapper(props: P): React.ReactElement {
    return React.createElement(
      SlotRegistryProvider,
      null,
      React.createElement(Component, props),
    );
  };
}

/** 重新导出常用 Slot 组件，方便 App.tsx 使用 */
export {
  SlotRegistryProvider,
  FooterSlot,
  AppTopSlot,
  AppBottomSlot,
  BeforeCardsSlot,
  AfterCardsSlot,
};

/** 在 App 启动时加载所有插件 */
export async function initializePlugins(): Promise<void> {
  const { getPluginHost } = await import('../../plugin/host.ts');
  const host = getPluginHost();
  try {
    await host.loadAll();
  } catch (e: any) {
    process.stderr.write(`[plugin] 初始化失败: ${e?.message || e}\n`);
  }
}
