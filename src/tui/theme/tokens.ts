// ════════════════════════════════════════════════════════════
// theme/tokens.ts — 黑白藏青主题（专业稳重，无 emoji）
// ════════════════════════════════════════════════════════════

export interface ThemeTokens {
  fg: {
    strong: string; // 标题、强调
    body: string;   // 正文
    sub: string;    // 次要文字
    meta: string;   // 元数据
    faint: string;  // 分隔线、最弱
  };
  tone: {
    brand: string;   // 藏青主色
    accent: string;  // 辅助色
    ok: string;      // 成功
    warn: string;    // 警告
    err: string;     // 错误
    info: string;    // 信息
  };
  surface: {
    bg: string;       // 背景
    cardBg: string;   // 卡片背景（通常透明）
    pillBg: string;   // 标签背景
  };
}

// 黑白藏青：深藏青背景 + 冷灰前景 + 藏青蓝强调
const navyProfessional: ThemeTokens = {
  fg: {
    strong: '#e6edf3', // 近白
    body: '#c9d1d9',   // 浅冷灰
    sub: '#8b949e',    // 中灰
    meta: '#6e7681',   // 暗灰
    faint: '#484f58',  // 最暗
  },
  tone: {
    brand: '#5b8def',   // 藏青蓝
    accent: '#79c0ff',  // 淡蓝
    ok: '#56d364',      // 绿
    warn: '#e3b341',    // 琥珀
    err: '#f85149',     // 红
    info: '#79c0ff',    // 蓝
  },
  surface: {
    bg: '#0b1020',      // 深藏青
    cardBg: 'transparent',
    pillBg: '#1a2238',  // 深藏青块
  },
};

export const THEME: ThemeTokens = navyProfessional;

// 语义化快捷引用
export const FG = THEME.fg;
export const TONE = THEME.tone;
export const SURFACE = THEME.surface;

// 几何符号（无 emoji，纯 Unicode）
export const GLYPH = {
  user: '>',           // 用户输入前缀
  assistant: '◆',      // AI 回复
  reasoning: '◇',      // 推理过程
  tool: '▸',           // 工具调用
  diff: '±',           // 代码变更
  ok: '✓',
  err: '✗',
  warn: '!',
  info: 'i',
  bullet: '·',
  arrow: '→',
  arrowDown: '↓',
  arrowUp: '↑',
  stripe: '▎',         // 卡片左边条
  dot: '●',
  ring: '○',
  half: '◐',
  square: '▢',
  cross: '✗',
  plus: '+',
  minus: '-',
  pipe: '│',
  ellipsis: '…',
  chevronRight: '›',
  chevronLeft: '‹',
  spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
} as const;
