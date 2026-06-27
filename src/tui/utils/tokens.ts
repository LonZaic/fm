// ════════════════════════════════════════════════════════════
// utils/tokens.ts — 轻量 token 估算（不调 API，纯本地启发式）
// ════════════════════════════════════════════════════════════
// 用途：流式输出时实时显示 token:输出数 / thinking:输出数，
// 让用户知道 AI 正在思考/输出。这只是粗估，不是精确计费。
//
// 启发式（参考 OpenAI/tiktoken 经验值）：
//   英文：约 4 字符 ≈ 1 token
//   中文：约 1.5 字符 ≈ 1 token（CJK 单字常对应 1-2 token）
//   标点/空白：英文空格算 0.25 token，中文标点算 0.5 token
// 混合文本按字符类型分别估算后求和，结果足够"实时变化"用。

/** 估算文本的 token 数（粗估，用于实时显示） */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let asciiChars = 0;
  let cjkChars = 0;
  let otherChars = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code <= 0x7f) {
      asciiChars++;
    } else if (code >= 0x4e00 && code <= 0x9fff) {
      cjkChars++;
    } else {
      otherChars++;
    }
  }
  // 英文 ~4字符/token，中文 ~1.5字符/token，其他 ~2字符/token
  const tokens = Math.round(asciiChars / 4 + cjkChars / 1.5 + otherChars / 2);
  return tokens;
}

/** 格式化 token 数为紧凑显示（如 1.2k） */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10000) return (n / 1000).toFixed(1) + 'k';
  return Math.round(n / 1000) + 'k';
}
