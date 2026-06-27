// ════════════════════════════════════════════════════════════
// renderer/index.ts — 自写 Ink 渲染层统一入口
// ════════════════════════════════════════════════════════════
// 渲染层职责：
//   1. 提供统一的卡片对齐规则（AlignedCard）
//   2. 提供中间消息区容器（MessageArea）
//   3. 提供渲染配置（createRendererConfig）
//   4. 保证所有卡片在中间区域整齐排列
//
// 现有 Card / CardStream 继续使用，渲染层作为抽象层：
//   - 新卡片建议用 AlignedCard（强制对齐）
//   - 中间区域用 MessageArea（强制布局）
//   - 渲染配置用 createRendererConfig（统一宽度计算）
//
// 视觉样式 100% 兼容现有主题（tokens.ts）。
// ════════════════════════════════════════════════════════════
export { AlignedCard } from './AlignedCard.js';
export type { AlignedCardProps } from './AlignedCard.tsx';
export { MessageArea } from './MessageArea.js';
export type { MessageAreaProps } from './MessageArea.tsx';
export { createRendererConfig } from './types.js';
export type { RendererConfig, RenderCardMeta, CardAlign } from './types.js';
