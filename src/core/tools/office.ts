// ============================================================
// Office 工具 — PPT 生成、Word 填充
// ============================================================
import { execSync } from 'child_process'
import { writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { dirname } from 'path'
import type { ToolDef } from '../types.js'

/**
 * PPT 生成工具
 * 使用 python-pptx 库生成 PPT 文件
 */
export const pptTool: ToolDef = {
  name: 'ppt_create',
  description: '创建 PowerPoint 演示文稿。提供标题和每页的内容（标题+要点），生成 .pptx 文件。',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'PPT 标题' },
      slides: {
        type: 'array',
        description: '幻灯片列表',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '本页标题' },
            bullets: { type: 'array', items: { type: 'string' }, description: '要点列表' },
          },
        },
      },
      outputPath: { type: 'string', description: '输出文件路径，如 E:/slides.pptx' },
    },
    required: ['title', 'slides', 'outputPath'],
  },
  handler: async (args) => {
    const title = args.title as string
    const slides = (args.slides as Array<{ title: string; bullets: string[] }>) || []
    const outputPath = args.outputPath as string

    // 生成 Python 脚本来创建 PPT
    const pythonScript = `
from pptx import Presentation
from pptx.util import Inches, Pt

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)

# 标题页
title_slide = prs.slides.add_slide(prs.slide_layouts[0])
title_slide.shapes.title.text = "${title.replace(/"/g, '\\"')}"

# 内容页
for slide_data in ${JSON.stringify(slides)}:
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = slide_data["title"]
    body = slide.shapes.placeholders[1]
    tf = body.text_frame
    for bullet in slide_data.get("bullets", []):
        p = tf.add_paragraph()
        p.text = bullet
        p.level = 0

prs.save("${outputPath.replace(/\\/g, '\\\\')}")
print("PPT 已生成: ${outputPath}")
`.trim()

    const dir = dirname(outputPath)
    if (!existsSync(dir)) await mkdir(dir, { recursive: true })

    // 写入临时 Python 脚本
    const tmpScript = `${outputPath}.gen.py`
    await writeFile(tmpScript, pythonScript, 'utf-8')

    try {
      const output = execSync(`python "${tmpScript}"`, {
        encoding: 'utf-8',
        timeout: 60000,
      })
      return output || `PPT 已生成: ${outputPath}`
    } catch (e: any) {
      throw new Error(`PPT 生成失败: ${e.stderr || e.message}`)
    } finally {
      // 清理临时脚本（跨平台：Windows 用 del，Unix 用 rm）
      try {
        const rm = process.platform === 'win32' ? `del "${tmpScript}"` : `rm -f "${tmpScript}"`
        execSync(rm)
      } catch {}
    }
  },
}

/**
 * Word 文档填充工具
 * 创建或编辑 Word 文档
 */
export const wordTool: ToolDef = {
  name: 'word_create',
  description: '创建 Word 文档（.docx）。提供标题和段落内容。',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: '文档标题' },
      paragraphs: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            heading: { type: 'string', description: '段落标题（可选）' },
            content: { type: 'string', description: '段落内容' },
          },
        },
      },
      outputPath: { type: 'string', description: '输出路径，如 E:/report.docx' },
    },
    required: ['title', 'paragraphs', 'outputPath'],
  },
  handler: async (args) => {
    const title = args.title as string
    const paragraphs = (args.paragraphs as Array<{ heading?: string; content: string }>) || []
    const outputPath = args.outputPath as string

    const pythonScript = `
from docx import Document
from docx.shared import Inches, Pt, RGBColor

doc = Document()
doc.add_heading("${title.replace(/"/g, '\\"')}", 0)

for pdata in ${JSON.stringify(paragraphs)}:
    if pdata.get("heading"):
        doc.add_heading(pdata["heading"], level=1)
    doc.add_paragraph(pdata.get("content", ""))

doc.save("${outputPath.replace(/\\/g, '\\\\')}")
print("Word 文档已生成: ${outputPath}")
`.trim()

    const dir = dirname(outputPath)
    if (!existsSync(dir)) await mkdir(dir, { recursive: true })

    const tmpScript = `${outputPath}.gen.py`
    await writeFile(tmpScript, pythonScript, 'utf-8')

    try {
      const output = execSync(`python "${tmpScript}"`, { encoding: 'utf-8', timeout: 60000 })
      return output || `Word 文档已生成: ${outputPath}`
    } catch (e: any) {
      throw new Error(`Word 生成失败: ${e.stderr || e.message}`)
    } finally {
      try { execSync(`del "${tmpScript}"`) } catch {}
    }
  },
}
