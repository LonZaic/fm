// ════════════════════════════════════════════════════════════
// utils/highlight.ts — 轻量语法高亮 tokenizer（正则版，无依赖）
// ════════════════════════════════════════════════════════════
// 用途：DiffCard 按语言着色代码（绿加红删 + 关键字/字符串/注释高亮）
// 对标 OpenCode/CC 的 diff 高亮，但用正则版（shiki 太重，启动慢）
//
// 支持语言：typescript/javascript/python/go/rust/java/json/bash
// 不支持的语言回退为不高亮（纯色），不报错
//
// 颜色（参考 GitHub Dark 主题，终端友好）：
//   关键字  → 粉紫 #ff7b72
//   字符串  → 浅绿 #a5d6ff
//   注释    → 灰   #8b949e
//   数字    → 浅蓝 #79c0ff
//   标识符  → 默认（不染色）
//   符号    → 默认
// ════════════════════════════════════════════════════════════

export interface HighlightToken {
  text: string;
  color?: string;
}

// ─── 语言关键字表 ───────────────────────────────────────────
const KEYWORDS: Record<string, Set<string>> = {
  typescript: new Set('const let var function return if else for while do switch case break continue class interface type enum extends implements import export from default async await new try catch finally throw typeof instanceof in of as void null undefined true false never unknown any string number boolean symbol object'.split(' ')),
  javascript: new Set('const let var function return if else for while do switch case break continue class extends import export from default async await new try catch finally throw typeof instanceof in of void null undefined true false'.split(' ')),
  python: new Set('def class return if elif else for while import from as try except finally raise with lambda yield async await pass break continue global nonlocal True False None and or not in is del assert lambda nonlocal'.split(' ')),
  go: new Set('func var const type struct interface return if else for switch case break continue package import go chan select defer range map range fallthrough default'.split(' ')),
  rust: new Set('fn let mut const static struct enum trait impl pub use mod return if else for while loop match move ref self Self as crate super where type async await unsafe extern'.split(' ')),
  java: new Set('public private protected class interface enum extends implements return if else for while do switch case break continue new try catch finally throw throws import package static final void int long double float boolean char byte short null true false this super'.split(' ')),
  bash: new Set('if then else elif fi for while do done case esac function return local export unset read echo printf source alias trap set shift unset'.split(' ')),
  // JSON 无关键字，但 true/false/null 需要高亮
  json: new Set(['true', 'false', 'null']),
};

// ─── 扩展名 → 语言 映射 ─────────────────────────────────────
const EXT_LANG: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.py': 'python', '.pyw': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.sh': 'bash', '.bash': 'bash', '.zsh': 'bash',
  '.json': 'json',
  '.json5': 'json',
};

/** 从文件路径推断语言（返回 undefined 表示不支持，回退纯色）*/
export function detectLang(filePath: string): string | undefined {
  const lower = filePath.toLowerCase();
  // 取最后一个扩展名（处理 .d.ts 这种）
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return undefined;
  const ext = lower.slice(dot);
  // .d.ts / .d.tsx → typescript
  if (lower.endsWith('.d.ts') || lower.endsWith('.d.tsx')) return 'typescript';
  return EXT_LANG[ext];
}

// ─── 颜色常量（GitHub Dark 主题）──────────────────────────
const C = {
  keyword: '#ff7b72',
  string: '#a5d6ff',
  comment: '#8b949e',
  number: '#79c0ff',
};

// ─── token 匹配正则 ────────────────────────────────────────
// 顺序很重要：注释和字符串必须在标识符前匹配
// 组1: 空白  组2: 行注释(// 或 #)  组3: 字符串引号  组4: 数字  组5: 标识符  组6: 其他符号
const TOKEN_RE = /(\s+)|(\/\/[^\n]*|#[^\n]*)|(["'`])(?:\\.|(?!\3).)*\3?|(\d+\.?\d*)|([A-Za-z_$][A-Za-z0-9_$]*)|([^\sA-Za-z0-9_$])/g;

/**
 * 把一行代码 tokenize 成带颜色的 token 数组
 * @param code  单行代码（不含换行）
 * @param lang  语言（detectLang 的返回值，undefined 则不高亮）
 */
export function tokenizeLine(code: string, lang?: string): HighlightToken[] {
  if (!lang) return [{ text: code }];
  const keywords = KEYWORDS[lang];
  if (!keywords) return [{ text: code }];

  const tokens: HighlightToken[] = [];
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(code)) !== null) {
    const [full, ws, comment, quote, num, ident, sym] = m;
    if (ws) {
      tokens.push({ text: ws });
    } else if (comment !== undefined) {
      tokens.push({ text: full, color: C.comment });
    } else if (quote) {
      tokens.push({ text: full, color: C.string });
    } else if (num !== undefined) {
      tokens.push({ text: full, color: C.number });
    } else if (ident !== undefined) {
      // 关键字高亮，其他标识符默认色
      tokens.push({ text: full, color: keywords.has(ident) ? C.keyword : undefined });
    } else if (sym !== undefined) {
      tokens.push({ text: full });
    }
  }
  return tokens;
}
