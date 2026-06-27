// ════════════════════════════════════════════════════════════
// core/agent/contextMode.ts — 上下文模式判断（压缩/接力路由）
// ────────────────────────────────────────────────────────────
// 用户要求: 压缩/接力切换交给 AI 语义判断，不靠固定任务分类。
//   - 写代码/做项目 → code 模式（接力：压缩+开新实例）
//   - 聊天/问答     → chat 模式（压缩：AI 摘要，同实例继续）
//   - code 模式有粘性：一旦开启保持到对话结束，下次继续写代码默认 code
//   - 共享一个阈值；接近阈值时切 code → 提前接力（避免写到一半被打断）
//
// 判断方式: 关键词匹配 + 工具行为信号（不调 AI，省 token+无延迟）
//   关键词: 写代码/实现/开发/做项目/refactor/重构/搭建/修复/写个/build 等
//   工具:   file_write / replace_in_file / bash / edit 等写操作 → code
//
// 详见 docs/JAM_HOUSE_DESIGN.md 第一章。
// ════════════════════════════════════════════════════════════
import type { ContextMode } from '../config.ts';

// 触发 code 模式的关键词（中英文）。命中任一 → code 模式
const CODE_KEYWORDS: readonly string[] = [
  // 中文：写代码/做项目
  '写代码', '写个', '写一段', '实现', '开发', '做项目', '做一个', '搭建', '搭一个',
  '重构', 'refactor', '修复', '修 bug', '修一下', '改一下代码', '优化代码',
  '添加功能', '加个功能', '新建文件', '创建文件', '修改文件', '删掉代码',
  '写测试', '补测试', '写组件', '写接口', '写函数', '写类',
  // 英文
  'implement', 'build', 'create', 'write a', 'write the', 'develop',
  'refactor', 'fix', 'patch', 'add feature', 'add a feature',
  'scaffold', 'generate', 'skeleton',
];

/** 写类工具（执行即 code 模式，无需看提示词） */
const CODE_TOOLS: Set<string> = new Set([
  'file_write', 'replace_in_file', 'edit', 'write',
  'bash', 'shell', 'run_command',
  'file_delete', 'delete', 'mkdir',
]);

/**
 * 判断一条用户提示词是否涉及代码工作
 * 启发式: 关键词命中即算。简短闲聊不会误判。
 */
export function isCodePrompt(userMessage: string): boolean {
  if (!userMessage) return false;
  const lower = userMessage.toLowerCase();
  return CODE_KEYWORDS.some(kw => lower.includes(kw.toLowerCase()));
}

/**
 * 判断本轮工具调用是否包含写操作
 * @param toolNames 本轮调用的工具名列表
 */
export function hasCodeToolCall(toolNames: string[]): boolean {
  return toolNames.some(n => CODE_TOOLS.has(n));
}

/**
 * 计算本轮应进入的模式（粘性: code 一旦开启保持到对话结束）
 *
 * @param userMessage 本轮用户提示词
 * @param toolNames   本轮调用的工具名（可能为空数组）
 * @param currentMode 当前模式（上一轮结束后）
 * @returns 新模式 + 是否本轮刚切到 code（用于触发提前接力）
 */
export function updateMode(
  userMessage: string,
  toolNames: string[],
  currentMode: ContextMode,
): { mode: ContextMode; switchedToCode: boolean } {
  // code 模式粘性：已经是 code → 保持（用户写完代码继续聊也保持 code，下次写代码不用重新判断）
  if (currentMode === 'code') {
    return { mode: 'code', switchedToCode: false };
  }
  // chat → code: 命中关键词 或 调了写工具
  const isCode = isCodePrompt(userMessage) || hasCodeToolCall(toolNames);
  if (isCode) {
    return { mode: 'code', switchedToCode: true };
  }
  return { mode: 'chat', switchedToCode: false };
}
