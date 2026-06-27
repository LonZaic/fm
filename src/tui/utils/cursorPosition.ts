// ════════════════════════════════════════════════════════════
// utils/cursorPosition.ts — 硬件光标精确定位（抄 cc useDeclaredCursor 思路）
// ════════════════════════════════════════════════════════════
// 背景：
//   cc (Claude Code) 用魔改 Ink 的 useDeclaredCursor，通过 Context
//   把光标相对 Box 的 (x,y) + DOM 节点传给渲染器，渲染器从 nodeCache
//   拿节点绝对屏幕坐标，用 cursorPosition(row,col) 绝对定位硬件光标。
//
//   标准 Ink 没有 nodeCache，但 Ink 内部 render-node-to-output 就是
//   用 yogaNode.getComputedLeft()/getComputedTop() 累加父节点偏移得到
//   绝对坐标的（见 node_modules/ink/build/render-node-to-output.js:82-83）。
//
//   所以我们抄这个逻辑：遍历 DOM 节点的 parentNode 链，累加 yoga offset，
//   得到节点在屏幕缓冲区的绝对 (x, y)，再用 CSI 绝对定位硬件光标。
//
//   这样无论屏幕怎么滚动、布局怎么变，光标都精确落在目标位置
//   （解决"光标在话中间"的 bug —— 之前用 stdout.rows-bottomOffset 手算，
//    但 Ink 重绘后硬件光标位置不确定，算错就偏移）。
// ════════════════════════════════════════════════════════════
import type { DOMElement } from 'ink';

export interface AbsolutePos {
  x: number;
  y: number;
}

/** 遍历 DOM 节点的 parentNode 链，累加 yoga offset 得到绝对屏幕坐标
 *  （抄 Ink 内部 render-node-to-output 的累加逻辑，标准 Ink 版本） */
export function getAbsolutePosition(node: DOMElement | null): AbsolutePos | null {
  if (!node?.yogaNode) return null;
  let x = 0;
  let y = 0;
  let current: DOMElement | undefined = node;
  while (current?.yogaNode) {
    x += current.yogaNode.getComputedLeft();
    y += current.yogaNode.getComputedTop();
    current = current.parentNode;
  }
  return { x, y };
}

/** 用 CSI 序列把硬件光标绝对定位到屏幕 (row, col)（1 基）
 *  \x1b[<row>;<col>H  =  CUP (Cursor Position) */
export function parkCursor(row: number, col: number): void {
  const r = Math.max(1, Math.round(row));
  const c = Math.max(1, Math.round(col));
  process.stdout.write(`\x1b[${r};${c}H`);
}

/** 显示/隐藏硬件光标 */
export function showCursor(): void {
  process.stdout.write('\x1b[?25h');
}
export function hideCursor(): void {
  process.stdout.write('\x1b[?25l');
}
