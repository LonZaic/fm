// ════════════════════════════════════════════════════════════
// core/cursor.ts — Cursor 类 + Kill Ring（移植自 ccm2）
// ────────────────────────────────────────────────────────────
// 核心思路：所有文本操作在扁平字符串上进行（非行数组），
//         通过 wrapText 计算视觉行用于光标移动和渲染。
//
// Kill Ring（剪切环）：
//   Ctrl+K → 删到行尾并入环  Ctrl+U → 删到行首并入环
//   Ctrl+W → 删前一个词并入环  Meta+Backspace → 同上
//   Ctrl+Y → yank（粘贴最近一次 kill）  Alt+Y → yank-pop（轮换）
//
// 文本操作：
//   Ctrl+A/E 行首/尾  Ctrl+B/F 左右  Ctrl+H 删前一字
//   Ctrl+D 删后一字（空时双按退出）  Alt+B/F 词移动  Alt+D 删后一词
//   Esc 双按清除输入  \ + Enter 强制换行  Shift/Alt+Enter 换行
// ════════════════════════════════════════════════════════════

// ─── Kill Ring（全局状态，跨输入框共享）───
const KILL_RING_MAX = 10
let killRing: string[] = []
let lastKillWasAppend = false
// yank-pop state
let yankStart = 0
let yankLength = 0
let yankWasLastAction = false
let yankRingIdx = 0

export function pushToKillRing(text: string, dir: 'prepend' | 'append' = 'append'): void {
  if (!text) return
  if (lastKillWasAppend && killRing.length > 0) {
    killRing[0] = dir === 'prepend' ? text + killRing[0]! : killRing[0]! + text
  } else {
    killRing.unshift(text)
    if (killRing.length > KILL_RING_MAX) killRing.pop()
  }
  lastKillWasAppend = true
  yankWasLastAction = false
}

export function getLastKill(): string { return killRing[0] ?? '' }
export function resetKillAppend(): void { lastKillWasAppend = false }

export function recordYankAt(start: number, length: number): void {
  yankStart = start; yankLength = length; yankWasLastAction = true; yankRingIdx = 0
}

export function yankPop(): { text: string; start: number; length: number } | null {
  if (!yankWasLastAction || killRing.length <= 1) return null
  yankRingIdx = (yankRingIdx + 1) % killRing.length
  return { text: killRing[yankRingIdx] ?? '', start: yankStart, length: yankLength }
}

export function updateYankLen(n: number): void { yankLength = n }
export function resetYankState(): void { yankWasLastAction = false }

// ─── Simple word-level helpers ───
const WORD_CHAR = /[\p{L}\p{N}_]/u
export function isWordChar(ch: string): boolean { return WORD_CHAR.test(ch) }

export function findPrevWordStart(text: string, pos: number): number {
  let i = pos - 1
  // skip non-word chars going left
  while (i >= 0 && !isWordChar(text[i]!)) i--
  // skip word chars going left
  while (i >= 0 && isWordChar(text[i]!)) i--
  return i + 1
}

export function findNextWordEnd(text: string, pos: number): number {
  let i = pos
  // skip word chars going right
  while (i < text.length && isWordChar(text[i]!)) i++
  // skip non-word chars going right
  while (i < text.length && !isWordChar(text[i]!)) i++
  return i
}

export function findNextWordStart(text: string, pos: number): number {
  let i = pos
  while (i < text.length && isWordChar(text[i]!)) i++
  while (i < text.length && !isWordChar(text[i]!)) i++
  return i
}

// ─── Token (连续同类字符块) 级别 ───
const ALNUM_SPAN = /^[\p{L}\p{N}_]+$/u
const SPACE_SPAN = /^\s+$/u

export function findTokenStart(text: string, pos: number): number {
  if (pos <= 0) return 0
  const ch = text[pos - 1]
  if (!ch) return pos
  const isAlnum = ALNUM_SPAN.test(ch)
  const isSpace = SPACE_SPAN.test(ch)
  let i = pos - 1
  if (isAlnum) { while (i > 0 && ALNUM_SPAN.test(text[i - 1]!)) i-- }
  else if (isSpace) { while (i > 0 && SPACE_SPAN.test(text[i - 1]!)) i-- }
  else i = pos  // punctuation: only delete the one char
  return i
}

// ─── 视觉行工具（基于 wrapText）───
import { wrapText } from '../tui/utils/wrap.js'

export interface VisualPos { line: number; column: number }

/**
 * 将扁平文本 + 列宽 → 视觉行数组，同时记录每行的字符偏移范围。
 */
export interface WrappedLine {
  text: string        // 渲染文本（已裁剪 trailing space？不，保留原始）
  startOffset: number // 在原始字符串中的起始偏移
  endOffset: number   // 在原始字符串中的结束偏移（不含换行符）
}

export function computeWrappedLines(text: string, columns: number): WrappedLine[] {
  // 先用 \n 分逻辑行，再每行 wrap
  const result: WrappedLine[] = []
  const logicalLines = text.split('\n')
  let offset = 0
  for (let i = 0; i < logicalLines.length; i++) {
    const line = logicalLines[i]!
    const wrapped = wrapText(line || ' ', Math.max(1, columns))
    for (const seg of wrapped) {
      result.push({ text: seg, startOffset: offset, endOffset: offset + seg.length })
    }
    offset += line.length + 1  // +1 for \n
  }
  // Remove the last +1 (no trailing \n)
  return result
}

// ─── Cursor Class ───
export class Cursor {
  constructor(
    readonly text: string,
    readonly offset: number,
    readonly cols: number,
  ) {}

  static create(text: string, cols: number, offset = 0): Cursor {
    return new Cursor(text, Math.max(0, Math.min(text.length, offset)), cols)
  }

  /** ccm2 兼容别名 */
  static fromText(text: string, cols: number, offset = 0): Cursor {
    return Cursor.create(text, cols, offset)
  }

  /** ccm2 兼容别名 — 同 getVisualPos */
  getPosition(): VisualPos { return this.getVisualPos() }

  // ── 视觉位置 ──
  wrappedLines(): WrappedLine[] { return computeWrappedLines(this.text, this.cols) }

  getVisualPos(): VisualPos {
    const lines = this.wrappedLines()
    let remaining = this.offset
    for (let i = 0; i < lines.length; i++) {
      const seg = lines[i]!
      const len = seg.endOffset - seg.startOffset
      if (remaining <= len) return { line: i, column: remaining }
      remaining -= len
    }
    // past end: last line
    const last = lines[lines.length - 1]
    if (last) return { line: lines.length - 1, column: last.endOffset - last.startOffset }
    return { line: 0, column: 0 }
  }

  /** 从视觉位置反推字符偏移 */
  getOffsetFromVisual(line: number, column: number): number {
    const lines = this.wrappedLines()
    if (lines.length === 0) return 0
    const target = lines[Math.min(line, lines.length - 1)]!
    return Math.min(target.startOffset + column, target.endOffset)
  }

  // ── 基础移动 ──
  isAtStart(): boolean { return this.offset === 0 }
  isAtEnd(): boolean { return this.offset >= this.text.length }

  left(): Cursor {
    if (this.offset === 0) return this
    return new Cursor(this.text, this.offset - 1, this.cols)
  }
  right(): Cursor {
    if (this.offset >= this.text.length) return this
    return new Cursor(this.text, this.offset + 1, this.cols)
  }

  prevWord(): Cursor {
    return new Cursor(this.text, findPrevWordStart(this.text, this.offset), this.cols)
  }
  nextWord(): Cursor {
    return new Cursor(this.text, findNextWordStart(this.text, this.offset), this.cols)
  }
  nextWordEnd(): Cursor {
    return new Cursor(this.text, findNextWordEnd(this.text, this.offset), this.cols)
  }

  startOfLine(): Cursor {
    // 视觉行首
    const pos = this.getVisualPos()
    const offset = this.getOffsetFromVisual(pos.line, 0)
    return new Cursor(this.text, offset, this.cols)
  }
  endOfLine(): Cursor {
    const pos = this.getVisualPos()
    const lines = this.wrappedLines()
    const target = lines[Math.min(pos.line, lines.length - 1)]
    if (!target) return this
    return new Cursor(this.text, target.endOffset, this.cols)
  }

  up(): Cursor {
    const pos = this.getVisualPos()
    if (pos.line === 0) return this
    const offset = this.getOffsetFromVisual(pos.line - 1, pos.column)
    return new Cursor(this.text, offset, this.cols)
  }
  down(): Cursor {
    const pos = this.getVisualPos()
    const lines = this.wrappedLines()
    if (pos.line >= lines.length - 1) return this
    const offset = this.getOffsetFromVisual(pos.line + 1, pos.column)
    return new Cursor(this.text, offset, this.cols)
  }

  // ── 逻辑行（段落）导航 ──
  // 与 up()/down()（视觉行）不同：这两个按 \n 分隔的真实段落跳转。
  // 多行输入时，↑ 在视觉行顶部会先跳到上一段落，到第一段顶部才触发历史导航。
  private findLogicalLineStart(fromOffset: number = this.offset): number {
    const prevNewline = this.text.lastIndexOf('\n', fromOffset - 1)
    return prevNewline === -1 ? 0 : prevNewline + 1
  }

  private findLogicalLineEnd(fromOffset: number = this.offset): number {
    const nextNewline = this.text.indexOf('\n', fromOffset)
    return nextNewline === -1 ? this.text.length : nextNewline
  }

  /** 上一个逻辑行（段落），保持列位置 */
  upLogicalLine(): Cursor {
    const currentStart = this.findLogicalLineStart()
    if (currentStart === 0) return new Cursor(this.text, 0, this.cols)
    const currentColumn = this.offset - currentStart
    const prevLineEnd = currentStart - 1  // 跳过 \n
    const prevLineStart = this.findLogicalLineStart(prevLineEnd)
    const prevLineLength = prevLineEnd - prevLineStart
    const clampedColumn = Math.min(currentColumn, prevLineLength)
    return new Cursor(this.text, prevLineStart + clampedColumn, this.cols)
  }

  /** 下一个逻辑行（段落），保持列位置 */
  downLogicalLine(): Cursor {
    const currentStart = this.findLogicalLineStart()
    const currentEnd = this.findLogicalLineEnd()
    if (currentEnd >= this.text.length) return new Cursor(this.text, this.text.length, this.cols)
    const currentColumn = this.offset - currentStart
    const nextLineStart = currentEnd + 1  // 跳过 \n
    const nextLineEnd = this.findLogicalLineEnd(nextLineStart)
    const nextLineLength = nextLineEnd - nextLineStart
    const clampedColumn = Math.min(currentColumn, nextLineLength)
    return new Cursor(this.text, nextLineStart + clampedColumn, this.cols)
  }

  equals(other: Cursor): boolean { return this.text === other.text && this.offset === other.offset }

  // ── 编辑操作（返回新 Cursor）──
  insert(chars: string): Cursor {
    const t = chars.replace(/\r/g, '\n')
    const text = this.text.slice(0, this.offset) + t + this.text.slice(this.offset)
    return new Cursor(text, this.offset + t.length, this.cols)
  }

  backspace(): Cursor {
    if (this.offset === 0) return this
    const text = this.text.slice(0, this.offset - 1) + this.text.slice(this.offset)
    return new Cursor(text, this.offset - 1, this.cols)
  }

  del(): Cursor {
    if (this.offset >= this.text.length) return this
    const text = this.text.slice(0, this.offset) + this.text.slice(this.offset + 1)
    return new Cursor(text, this.offset, this.cols)
  }

  /** 删到视觉行首，返回 (新光标, 被删文本) */
  deleteToLineStart(): { cursor: Cursor; killed: string } {
    const pos = this.getVisualPos()
    const lineStart = this.getOffsetFromVisual(pos.line, 0)
    const killed = this.text.slice(lineStart, this.offset)
    const text = this.text.slice(0, lineStart) + this.text.slice(this.offset)
    return { cursor: new Cursor(text, lineStart, this.cols), killed }
  }

  /** 删到视觉行尾，返回 (新光标, 被删文本) */
  deleteToLineEnd(): { cursor: Cursor; killed: string } {
    const pos = this.getVisualPos()
    const lines = this.wrappedLines()
    const target = lines[Math.min(pos.line, lines.length - 1)]
    if (!target) return { cursor: this, killed: '' }
    const killed = this.text.slice(this.offset, target.endOffset)
    const text = this.text.slice(0, this.offset) + this.text.slice(target.endOffset)
    return { cursor: new Cursor(text, this.offset, this.cols), killed }
  }

  /** 删前一个词，返回 (新光标, 被删文本) */
  deleteWordBefore(): { cursor: Cursor; killed: string } {
    const start = findPrevWordStart(this.text, this.offset)
    const killed = this.text.slice(start, this.offset)
    const text = this.text.slice(0, start) + this.text.slice(this.offset)
    return { cursor: new Cursor(text, start, this.cols), killed }
  }

  /** 删后一个词，返回 (新光标, 被删文本) */
  deleteWordAfter(): { cursor: Cursor; killed: string } {
    const end = findNextWordEnd(this.text, this.offset)
    const killed = this.text.slice(this.offset, end)
    const text = this.text.slice(0, this.offset) + this.text.slice(end)
    return { cursor: new Cursor(text, this.offset, this.cols), killed }
  }

  /** 删前一个 token（同类字符块），失败回退到 backspace */
  deleteTokenBefore(): Cursor | null {
    const start = findTokenStart(this.text, this.offset)
    if (start === this.offset) return null
    const text = this.text.slice(0, start) + this.text.slice(this.offset)
    return new Cursor(text, start, this.cols)
  }
}
