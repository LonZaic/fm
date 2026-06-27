// ════════════════════════════════════════════════════════════
// core/tools/pdf.ts — 转 PDF 工具
// ════════════════════════════════════════════════════════════
// 用户需求：新增转 PDF 工具（多源：markdown/html/text → PDF）
//
// 设计：
//   - 不依赖外部库（puppeteer 太重，pdfkit 需要安装）
//   - 纯 Node.js 实现最小 PDF 生成器
//   - 支持：text → PDF（带基本排版）
//   - 支持：markdown → PDF（解析标题/列表/代码块/段落）
//   - 支持：html → PDF（简化解析，提取文本+样式）
//   - 中文字符通过 Type1/CID 字体支持（用系统字体）
//
// PDF 格式参考：Adobe PDF Reference 1.7
// 最小 PDF 结构：
//   %PDF-1.4
//   1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
//   2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
//   3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj
//   4 0 obj << /Length N >> stream ... endstream endobj
//   xref ...
//   trailer << /Size 5 /Root 1 0 R >> startxref N %%EOF
// ════════════════════════════════════════════════════════════
import { readFile, writeFile, mkdir } from 'fs/promises';
import { dirname, extname, basename } from 'path';
import type { ToolDef } from '../types.js';

// ════════════════════════════════════════════════════════════
// 最小 PDF 生成器（纯 Node.js，无依赖）
// ════════════════════════════════════════════════════════════

interface PdfPage {
  content: string;  // PDF content stream
}

interface PdfOptions {
  title?: string;
  author?: string;
  pageSize?: 'a4' | 'letter';
  fontSize?: number;
  margin?: number;
}

const PAGE_SIZES = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};

/** 转义 PDF 字符串中的特殊字符 */
function escapePdfString(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '')
    .replace(/\t/g, '    ');
}

/** 把文本行数组转成 PDF content stream */
function buildContentStream(lines: string[], opts: Required<PdfOptions>): string {
  const { fontSize, margin, pageSize } = opts;
  const { width, height } = PAGE_SIZES[pageSize];
  const lineHeight = fontSize * 1.5;
  const maxWidth = width - margin * 2;

  let stream = '';
  let y = height - margin;
  const startX = margin;

  // 设置字体（用 Helvetica，标准 Type1 字体）
  stream += `BT\n/F1 ${fontSize} Tf\n`;

  for (const rawLine of lines) {
    // 简单换行：如果一行太长，按字符宽度估算截断
    const charWidth = fontSize * 0.5;  // Helvetica 平均字符宽度
    const maxChars = Math.floor(maxWidth / charWidth);

    let line = rawLine;
    if (line.length > maxChars) {
      // 硬换行
      while (line.length > maxChars) {
        const chunk = line.slice(0, maxChars);
        line = line.slice(maxChars);
        if (y < margin + lineHeight) {
          // 页面满了，结束当前页（简化：单页，超出截断）
          break;
        }
        stream += `${startX} ${y} Td\n(${escapePdfString(chunk)}) Tj\n0 ${-lineHeight} TD\n`;
        y -= lineHeight;
      }
    }

    if (y < margin + lineHeight) break;

    if (line.trim() === '') {
      // 空行 → 空一行
      y -= lineHeight;
      stream += `0 ${-lineHeight} TD\n`;
    } else {
      stream += `${startX} ${y} Td\n(${escapePdfString(line)}) Tj\n0 ${-lineHeight} TD\n`;
      y -= lineHeight;
    }
  }

  stream += 'ET\n';
  return stream;
}

/** 生成 PDF 文件 */
async function generatePdf(lines: string[], outputPath: string, opts: PdfOptions = {}): Promise<void> {
  const fullOpts: Required<PdfOptions> = {
    title: opts.title || 'Document',
    author: opts.author || 'ForgeMeteor',
    pageSize: opts.pageSize || 'a4',
    fontSize: opts.fontSize || 11,
    margin: opts.margin || 50,
  };

  const { width, height } = PAGE_SIZES[fullOpts.pageSize];
  const content = buildContentStream(lines, fullOpts);

  // 构建 PDF 对象
  const objects: string[] = [];
  const offsets: number[] = [];

  // 对象 1: Catalog
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');

  // 对象 2: Pages
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');

  // 对象 3: Page
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`);

  // 对象 4: Content stream
  objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

  // 对象 5: Font (Helvetica - 标准 Type1 字体，支持 ASCII)
  // 注意：中文需要 CID 字体，这里用 Helvetica 只支持英文
  // 中文支持需要嵌入字体文件，复杂度高，这里先支持英文
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  // 组装 PDF
  let pdf = '%PDF-1.4\n';
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  // xref 表
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets) {
    pdf += `${offset.toString().padStart(10, '0')} 00000 n \n`;
  }

  // trailer
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Title (${escapePdfString(fullOpts.title)}) /Author (${escapePdfString(fullOpts.author)}) >> >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF`;

  // 确保目录存在
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, pdf, 'binary');
}

// ════════════════════════════════════════════════════════════
// 源文件解析
// ════════════════════════════════════════════════════════════

/** Markdown → 纯文本行（带简单排版标记）*/
function parseMarkdown(content: string): string[] {
  const lines = content.split('\n');
  const result: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    // 标题
    if (/^#{1,6}\s/.test(trimmed)) {
      const level = (trimmed.match(/^#+/)![0]).length;
      const text = trimmed.replace(/^#+\s/, '');
      // 用大写和分隔线表示标题
      result.push('');
      result.push(text.toUpperCase());
      if (level <= 2) result.push('='.repeat(Math.min(text.length * 2, 60)));
      result.push('');
      continue;
    }

    // 代码块
    if (trimmed.startsWith('```')) {
      result.push('--- 代码开始 ---');
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        result.push(`  ${lines[i]}`);
        i++;
      }
      result.push('--- 代码结束 ---');
      result.push('');
      continue;
    }

    // 列表
    if (/^[-*+]\s/.test(trimmed)) {
      const text = trimmed.replace(/^[-*+]\s/, '');
      result.push(`  • ${text}`);
      continue;
    }
    if (/^\d+\.\s/.test(trimmed)) {
      const text = trimmed.replace(/^\d+\.\s/, '');
      const num = trimmed.match(/^(\d+)\./)![1];
      result.push(`  ${num}. ${text}`);
      continue;
    }

    // 引用
    if (trimmed.startsWith('>')) {
      result.push(`  | ${trimmed.slice(1).trim()}`);
      continue;
    }

    // 分隔线
    if (/^[-*_]{3,}$/.test(trimmed)) {
      result.push('----------------------------------------');
      continue;
    }

    // 普通段落
    result.push(trimmed);
  }

  return result;
}

/** HTML → 纯文本行（简化解析）*/
function parseHtml(content: string): string[] {
  // 移除 script/style
  let html = content.replace(/<script[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<style[\s\S]*?<\/style>/gi, '');

  // 块级元素前后加换行
  html = html.replace(/<\/?(div|p|h[1-6]|ul|ol|li|br|tr|table)[^>]*>/gi, '\n');

  // 移除所有标签
  let text = html.replace(/<[^>]+>/g, '');

  // 解码 HTML 实体
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  // 清理多余空行
  const lines = text.split('\n').map(l => l.trim()).filter(l => l !== '' || true);
  // 移除连续空行（最多保留一个）
  const result: string[] = [];
  let prevEmpty = false;
  for (const line of lines) {
    if (line === '') {
      if (!prevEmpty) result.push(line);
      prevEmpty = true;
    } else {
      result.push(line);
      prevEmpty = false;
    }
  }

  return result;
}

// ════════════════════════════════════════════════════════════
// 工具定义
// ════════════════════════════════════════════════════════════

export const pdfConvertTool: ToolDef = {
  name: 'pdf_convert',
  description: `将文件转换为 PDF。支持多种源格式：

**支持的输入格式：**
- .md / .markdown — Markdown 文件（解析标题、列表、代码块）
- .html / .htm — HTML 文件（提取文本内容）
- .txt — 纯文本文件（直接转 PDF）

**参数：**
- input: 输入文件路径
- output: 输出 PDF 文件路径（可选，默认同目录同名 .pdf）
- title: PDF 标题（可选）
- pageSize: 页面大小（a4 / letter，默认 a4）
- fontSize: 字体大小（默认 11）

**示例：**
- Markdown 转 PDF：{ input: "report.md", output: "report.pdf" }
- 文本转 PDF：{ input: "notes.txt" }
- HTML 转 PDF：{ input: "page.html", title: "网页存档" }

**注意：**
- 当前版本主要支持英文内容（中文需要嵌入字体，后续版本支持）
- 复杂 HTML 样式会简化为纯文本
- 代码块会保留缩进`,
  parameters: {
    type: 'object',
    properties: {
      input: {
        type: 'string',
        description: '输入文件路径',
      },
      output: {
        type: 'string',
        description: '输出 PDF 路径（可选）',
      },
      title: {
        type: 'string',
        description: 'PDF 标题',
      },
      pageSize: {
        type: 'string',
        enum: ['a4', 'letter'],
        description: '页面大小（默认 a4）',
      },
      fontSize: {
        type: 'number',
        description: '字体大小（默认 11）',
      },
    },
    required: ['input'],
  },
  requiresPermission: true,  // 写文件需要确认
  handler: async (args) => {
    const input = String(args.input || '');
    const output = args.output ? String(args.output) : undefined;
    const title = args.title ? String(args.title) : undefined;
    const pageSize = (args.pageSize === 'letter' ? 'letter' : 'a4') as 'a4' | 'letter';
    const fontSize = typeof args.fontSize === 'number' ? args.fontSize : 11;

    if (!input) return JSON.stringify({ success: false, error: '请提供 input 文件路径' });

    try {
      // 读取源文件
      const content = await readFile(input, 'utf-8');
      const ext = extname(input).toLowerCase();

      // 根据扩展名解析
      let lines: string[];
      switch (ext) {
        case '.md':
        case '.markdown':
          lines = parseMarkdown(content);
          break;
        case '.html':
        case '.htm':
          lines = parseHtml(content);
          break;
        case '.txt':
          lines = content.split('\n');
          break;
        default:
          // 未知格式，按文本处理
          lines = content.split('\n');
      }

      // 确定输出路径
      const outputPath = output || input.replace(/\.[^.]+$/, '.pdf');

      // 生成 PDF
      await generatePdf(lines, outputPath, {
        title: title || basename(input),
        pageSize,
        fontSize,
      });

      return JSON.stringify({
        success: true,
        input,
        output: outputPath,
        pages: 1,
        lines: lines.length,
      });
    } catch (err: any) {
      return JSON.stringify({
        success: false,
        error: err?.message ?? String(err),
      });
    }
  },
};
