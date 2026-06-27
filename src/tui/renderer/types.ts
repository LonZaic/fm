// ════════════════════════════════════════════════════════════
// renderer/types.ts — 渲染层类型定义
// ════════════════════════════════════════════════════════════
// 自写渲染层：把 Ink 的卡片渲染抽象成统一的渲染 API
//   - 统一卡片宽度（基于终端列数 - padding）
//   - 统一左边对齐（stripe 列）
//   - 统一间距（marginTop / gap）
//   - 保持现有视觉样式 100% 不变
//
// 设计：渲染层不替换 Ink 的 reconciler，而是在 Ink 之上封装
// 一层"消息区布局规则"，确保所有卡片在中间区域整齐排列。
// ════════════════════════════════════════════════════════════

/** 渲染层配置 */
export interface RendererConfig {
  /** 终端总列数 */
  cols: number;
  /** 左边 stripe 列宽（固定 1） */
  stripeWidth: number;
  /** 卡片左边 padding（stripe 之后的内容缩进） */
  contentPaddingLeft: number;
  /** 卡片之间垂直间距 */
  cardGap: number;
  /** 卡片最大内容宽度（自动计算） */
  maxContentWidth: number;
}

/** 根据终端列数计算渲染配置 */
export function createRendererConfig(cols: number): RendererConfig {
  const stripeWidth = 1;
  const contentPaddingLeft = 1;
  // 内容宽度 = 总列数 - stripe - 左 padding - 右留白
  const maxContentWidth = Math.max(20, cols - stripeWidth - contentPaddingLeft - 1);
  return {
    cols,
    stripeWidth,
    contentPaddingLeft,
    cardGap: 0,  // 卡片间距由 Card 自身 marginTop 控制
    maxContentWidth,
  };
}

/** 卡片对齐方式 */
export type CardAlign = 'left' | 'right';

/** 渲染层提供的卡片元信息 */
export interface RenderCardMeta {
  /** 卡片唯一 ID */
  id: string;
  /** 卡片类型 */
  kind: string;
  /** 是否活跃（流式中/工具运行中） */
  active: boolean;
  /** 对齐方式（默认 left） */
  align?: CardAlign;
}
