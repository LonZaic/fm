// ════════════════════════════════════════════════════════════
// utils/wrap.ts — 文本换行 + 宽度计算（CJK 安全）
// ════════════════════════════════════════════════════════════
import stringWidth from 'string-width';

/** 计算字符串显示宽度（CJK=2, ASCII=1） */
export function cellWidth(s: string): number {
  return stringWidth(s) ?? s.length;
}

/** 按显示宽度截断字符串，超出部分用 ellipsis 替代 */
export function clipToCells(s: string, maxCells: number, ellipsis = '…'): string {
  const w = cellWidth(s);
  if (w <= maxCells) return s;
  // 逐字符削减
  let acc = '';
  let accW = 0;
  const ellW = cellWidth(ellipsis);
  for (const ch of s) {
    const chW = cellWidth(ch);
    if (accW + chW + ellW > maxCells) break;
    acc += ch;
    accW += chW;
  }
  return acc + ellipsis;
}

/** 按显示宽度换行，返回行数组 */
export function wrapText(s: string, maxCells: number): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    if (para === '') {
      out.push('');
      continue;
    }
    // 按空格分词，但 CJK 字符各自成词
    const tokens: string[] = [];
    let buf = '';
    for (const ch of para) {
      if (/\s/.test(ch)) {
        if (buf) tokens.push(buf);
        tokens.push(ch);
        buf = '';
      } else if (cellWidth(ch) >= 2) {
        if (buf) tokens.push(buf);
        tokens.push(ch);
        buf = '';
      } else {
        buf += ch;
      }
    }
    if (buf) tokens.push(buf);

    let line = '';
    let lineW = 0;
    for (const tok of tokens) {
      const tokW = cellWidth(tok);
      if (lineW + tokW > maxCells && line) {
        out.push(line.trimEnd());
        line = tok.startsWith(' ') ? tok.trimStart() : tok;
        lineW = cellWidth(line);
      } else {
        line += tok;
        lineW += tokW;
      }
    }
    if (line) out.push(line.trimEnd());
  }
  return out;
}

/** 格式化数字为 k/M */
export function formatNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** 格式化成本 */
export function formatCost(usd: number): string {
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}
