// ════════════════════════════════════════════════════════════
// hooks/useInputBuffer.ts — 输入缓冲区 reducer + 多行编辑核心
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code 的 useInputBuffer：把多行文本当作 lines[]
// 维护 cursorRow/cursorCol 两维光标
//
// 职责：
//   - insert / newline / backspace / delete / left / right / up / down
//   - home / end / clear / replace
//   - 单字符插入立即返回，多字符（粘贴）一次插入多行
//
// 设计原则：纯 reducer，无副作用，无 React 依赖（除了类型）
// ════════════════════════════════════════════════════════════
import type { ReactElement } from 'react';

export interface InputState {
  lines: string[];
  cursorRow: number;
  cursorCol: number;
}

export type InputAction =
  | { type: 'insert'; text: string }
  | { type: 'newline' }
  | { type: 'backspace' }
  | { type: 'delete' }
  | { type: 'left' }
  | { type: 'right' }
  | { type: 'up' }
  | { type: 'down' }
  | { type: 'home' }
  | { type: 'end' }
  | { type: 'clear' }
  | { type: 'replace'; text: string };

/** 初始输入态 */
export const initialInputState: InputState = {
  lines: [''],
  cursorRow: 0,
  cursorCol: 0,
};

/**
 * 输入 reducer — 纯函数，无副作用
 *
 * 处理所有文本编辑操作，维护 lines[] 数组 + cursorRow/Col
 * 单字符插入走快速路径（slice + concat）
 * 多字符（粘贴/IME 一次输入多字）走 split('\n') 路径
 */
export function inputReducer(state: InputState, action: InputAction): InputState {
  switch (action.type) {
    case 'insert': {
      const lines = [...state.lines];
      const row = state.cursorRow;
      const col = state.cursorCol;
      const text = action.text.replace(/\r/g, '');
      // 单字符快速路径
      if (text.length === 1) {
        lines[row] = lines[row].slice(0, col) + text + lines[row].slice(col);
        return { lines, cursorRow: row, cursorCol: col + 1 };
      }
      // 多字符可能含换行
      const parts = text.split('\n');
      if (parts.length === 1) {
        lines[row] = lines[row].slice(0, col) + text + lines[row].slice(col);
        return { lines, cursorRow: row, cursorCol: col + text.length };
      }
      // 多行插入：在光标处切开
      const before = lines[row].slice(0, col);
      const after = lines[row].slice(col);
      const newLines = [before + parts[0]!];
      for (let i = 1; i < parts.length - 1; i++) newLines.push(parts[i]!);
      newLines.push(parts[parts.length - 1]! + after);
      lines.splice(row, 1, ...newLines);
      return {
        lines,
        cursorRow: row + parts.length - 1,
        cursorCol: parts[parts.length - 1]!.length,
      };
    }
    case 'newline': {
      const lines = [...state.lines];
      const row = state.cursorRow;
      const col = state.cursorCol;
      const before = lines[row].slice(0, col);
      const after = lines[row].slice(col);
      lines[row] = before;
      lines.splice(row + 1, 0, after);
      return { lines, cursorRow: row + 1, cursorCol: 0 };
    }
    case 'backspace': {
      const lines = [...state.lines];
      const row = state.cursorRow;
      const col = state.cursorCol;
      if (col > 0) {
        lines[row] = lines[row].slice(0, col - 1) + lines[row].slice(col);
        return { lines, cursorRow: row, cursorCol: col - 1 };
      }
      // 跨行合并到上一行
      if (row > 0) {
        const prev = lines[row - 1]!;
        lines[row - 1] = prev + lines[row];
        lines.splice(row, 1);
        return { lines, cursorRow: row - 1, cursorCol: prev.length };
      }
      return state;
    }
    case 'delete': {
      const lines = [...state.lines];
      const row = state.cursorRow;
      const col = state.cursorCol;
      if (col < lines[row]!.length) {
        lines[row] = lines[row].slice(0, col) + lines[row].slice(col + 1);
        return { lines, cursorRow: row, cursorCol: col };
      }
      // 跨行合并到下一行
      if (row < lines.length - 1) {
        lines[row] = lines[row] + lines[row + 1]!;
        lines.splice(row + 1, 1);
        return { lines, cursorRow: row, cursorCol: col };
      }
      return state;
    }
    case 'left':
      if (state.cursorCol > 0) return { ...state, cursorCol: state.cursorCol - 1 };
      if (state.cursorRow > 0) {
        return {
          ...state,
          cursorRow: state.cursorRow - 1,
          cursorCol: state.lines[state.cursorRow - 1]!.length,
        };
      }
      return state;
    case 'right':
      if (state.cursorCol < state.lines[state.cursorRow]!.length) {
        return { ...state, cursorCol: state.cursorCol + 1 };
      }
      if (state.cursorRow < state.lines.length - 1) {
        return { ...state, cursorRow: state.cursorRow + 1, cursorCol: 0 };
      }
      return state;
    case 'up':
      if (state.cursorRow > 0) {
        const prevLen = state.lines[state.cursorRow - 1]!.length;
        return {
          ...state,
          cursorRow: state.cursorRow - 1,
          cursorCol: Math.min(state.cursorCol, prevLen),
        };
      }
      return state;
    case 'down':
      if (state.cursorRow < state.lines.length - 1) {
        const nextLen = state.lines[state.cursorRow + 1]!.length;
        return {
          ...state,
          cursorRow: state.cursorRow + 1,
          cursorCol: Math.min(state.cursorCol, nextLen),
        };
      }
      return state;
    case 'home':
      return { ...state, cursorCol: 0 };
    case 'end':
      return { ...state, cursorCol: state.lines[state.cursorRow]!.length };
    case 'clear':
      return { lines: [''], cursorRow: 0, cursorCol: 0 };
    case 'replace': {
      const lines = action.text.split('\n');
      return {
        lines: lines.length ? lines : [''],
        cursorRow: lines.length - 1,
        cursorCol: (lines[lines.length - 1] ?? '').length,
      };
    }
    default:
      return state;
  }
}

/** 获取当前文本（join 多行为单字符串） */
export function getText(state: InputState): string {
  return state.lines.join('\n');
}

/** 输入是否为空 */
export function isEmpty(state: InputState): boolean {
  return state.lines.length === 1 && state.lines[0] === '';
}

/** 占位类型，保持文件结构对称（与 React 解耦） */
export type InputBufferView = ReactElement | null;
