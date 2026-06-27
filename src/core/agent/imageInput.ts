// ════════════════════════════════════════════════════════════
// agent/imageInput.ts — 多模态输入：粘贴图片进上下文
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "粘贴图片直接进上下文（终端支持 iTerm2/ kitty 图形协议）"
//
// 终端粘贴图片的几种协议：
//   1. OSC 1337 (iTerm2): \x1b]1337;File=inline=1;width=...:base64\x07
//   2. Kitty graphics: \x1b_Ga=p,f=32,t=d;base64\x1b\\
//   3. bracketed paste 中的 base64 PNG（部分终端）
//   4. 直接 stdin 二进制（最罕见）
//
// 实现：监听 stdin raw 数据，匹配协议前缀 → 抽取 base64 → dataURL
//      → 通过回调注入对话上下文
//
// 单文件、纯函数、无副作用：
//   - createImageInputListener(): 返回 { start, stop }
//   - start(): 绑定 stdin 'data' 事件
//   - stop(): 解绑
//   - onImage(cb): 注册回调，cb 收到 dataURL
// ════════════════════════════════════════════════════════════

export interface ImageData {
  /** data URL，可直接传给支持视觉的 LLM */
  dataUrl: string;
  /** 推断的 MIME 类型 */
  mimeType: string;
  /** 字节大小（原始 base64 解码后） */
  byteSize: number;
  /** 来源协议 */
  protocol: 'iterm2' | 'kitty' | 'bracketed-paste' | 'unknown';
}

export type ImageInputCallback = (img: ImageData) => void;

// 协议正则（dotAll 让 . 跨行）
const ITERM2_RE = /\x1b\]1337;File=inline=1;[^\x07]*:([A-Za-z0-9+/=]+)\x07/g;
const KITTY_RE = /\x1b_G[a-zA-Z0-9,;]*f=(\d+),?[^\\]*;?([A-Za-z0-9+/=]*)\x1b\\/g;

/**
 * 从原始 stdin 数据中提取所有图片
 */
export function extractImagesFromChunk(raw: Buffer | string): { images: ImageData[]; cleaned: string } {
  const str = Buffer.isBuffer(raw) ? raw.toString('latin1') : raw;
  const images: ImageData[] = [];

  // iTerm2 协议
  let m: RegExpExecArray | null;
  const itermRe = new RegExp(ITERM2_RE);
  while ((m = itermRe.exec(str)) !== null) {
    const b64 = m[1]!;
    const mime = inferMimeFromItermArgs(m[0]);
    const dataUrl = `data:${mime};base64,${b64}`;
    images.push({
      dataUrl,
      mimeType: mime,
      byteSize: Math.floor(b64.length * 3 / 4),
      protocol: 'iterm2',
    });
  }

  // Kitty 协议
  const kittyRe = new RegExp(KITTY_RE);
  while ((m = kittyRe.exec(str)) !== null) {
    const formatCode = m[1];
    const b64 = m[2] || '';
    if (!b64) continue;
    const mime = inferMimeFromKittyFormat(formatCode);
    const dataUrl = `data:${mime};base64,${b64}`;
    images.push({
      dataUrl,
      mimeType: mime,
      byteSize: Math.floor(b64.length * 3 / 4),
      protocol: 'kitty',
    });
  }

  // 清理：从原字符串删除所有协议序列
  let cleaned = str
    .replace(ITERM2_RE, '')
    .replace(KITTY_RE, '');

  return { images, cleaned };
}

function inferMimeFromItermArgs(seq: string): string {
  if (seq.includes('name=') && seq.includes('.png')) return 'image/png';
  if (seq.includes('name=') && seq.includes('.jpg')) return 'image/jpeg';
  if (seq.includes('name=') && seq.includes('.gif')) return 'image/gif';
  if (seq.includes('name=') && seq.includes('.webp')) return 'image/webp';
  return 'image/png'; // 默认
}

function inferMimeFromKittyFormat(code?: string): string {
  switch (code) {
    case '32': return 'image/png';
    case '24': return 'image/jpeg';
    case '100': return 'image/webp';
    default: return 'image/png';
  }
}

/**
 * 创建图片输入监听器
 *
 * 用法：
 *   const listener = createImageInputListener();
 *   listener.onImage((img) => {
 *     // 把 img.dataUrl 注入到对话的 user message 里
 *   });
 *   listener.start();
 *   // 程序退出时：
 *   listener.stop();
 */
export function createImageInputListener(): {
  start: () => void;
  stop: () => void;
  onImage: (cb: ImageInputCallback) => void;
} {
  const callbacks: ImageInputCallback[] = [];
  let bound = false;

  const onData = (chunk: Buffer | string) => {
    const { images } = extractImagesFromChunk(chunk);
    if (images.length === 0) return;
    for (const img of images) {
      for (const cb of callbacks) {
        try { cb(img); } catch { /* 回调失败不影响后续 */ }
      }
    }
  };

  return {
    start() {
      if (bound) return;
      bound = true;
      // 监听 stdin 的原始数据
      // 注意：必须在 raw mode 下才能拿到完整的转义序列
      if (process.stdin.isTTY) {
        process.stdin.on('data', onData);
      }
    },
    stop() {
      if (!bound) return;
      bound = false;
      if (process.stdin.isTTY) {
        process.stdin.off('data', onData);
      }
    },
    onImage(cb: ImageInputCallback) {
      callbacks.push(cb);
    },
  };
}

/**
 * 把图片 dataURL 包装成 LLM 能理解的消息格式
 *
 * DeepSeek / Anthropic / OpenAI 的视觉消息格式略有不同，
 * 这里返回一个通用结构，由调用方转换成对应 API 格式。
 */
export function buildImageMessage(
  text: string,
  images: ImageData[],
): { role: 'user'; content: string } {
  if (images.length === 0) {
    return { role: 'user', content: text };
  }

  // 把图片用 markdown 形式插入文本，附带 data URL
  // 调用方需要识别这种格式并转换成 API 的多模态 content 数组
  const imageBlocks = images.map((img, i) =>
    `[image:${i + 1}] mime=${img.mimeType} size=${img.byteSize}bytes protocol=${img.protocol}\ndata:${img.mimeType};base64,${img.dataUrl.split(',')[1]}`
  ).join('\n\n');

  const merged = text.trim()
    ? `${text}\n\n[attached images: ${images.length}]\n${imageBlocks}`
    : `[attached images: ${images.length}]\n${imageBlocks}`;

  return { role: 'user', content: merged };
}
