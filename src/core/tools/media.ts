// ============================================================
// 媒体工具 — 视频合并、图片处理
// ============================================================
import { execSync } from 'child_process'
import { existsSync } from 'fs'
import type { ToolDef } from '../types.js'

/**
 * 视频合并工具（使用 ffmpeg）
 */
export const videoMergeTool: ToolDef = {
  name: 'video_merge',
  description: '合并多个视频文件。需要安装 ffmpeg。支持 MP4、AVI、MOV 等格式。',
  parameters: {
    type: 'object',
    properties: {
      inputFiles: {
        type: 'array',
        items: { type: 'string' },
        description: '输入视频文件路径列表',
      },
      outputPath: { type: 'string', description: '输出文件路径，如 E:/merged.mp4' },
    },
    required: ['inputFiles', 'outputPath'],
  },
  handler: async (args) => {
    const inputFiles = args.inputFiles as string[]
    const outputPath = args.outputPath as string

    // 检查 ffmpeg 是否可用
    try {
      execSync('ffmpeg -version', { encoding: 'utf-8', timeout: 10000 })
    } catch {
      throw new Error('未安装 ffmpeg。请先安装：https://ffmpeg.org/download.html')
    }

    // 检查输入文件
    for (const f of inputFiles) {
      if (!existsSync(f)) throw new Error(`文件不存在: ${f}`)
    }

    // 生成文件列表
    const fileList = inputFiles.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join('\n')
    const listFile = `${outputPath}.filelist.txt`

    try {
      // 写入文件列表（Windows 用 PowerShell）
      if (process.platform === 'win32') {
        const psCmd = `@'${fileList}'@ | Out-File -Encoding utf8 "${listFile}"`
        execSync(`powershell -Command "${psCmd.replace(/"/g, '\\"')}"`, { encoding: 'utf-8', timeout: 30000 })
      }

      // 执行 ffmpeg 合并
      const cmd = `ffmpeg -y -f concat -safe 0 -i "${listFile}" -c copy "${outputPath}"`
      execSync(cmd, { encoding: 'utf-8', timeout: 300000 })
      return `视频已合并: ${outputPath}`
    } catch (e: any) {
      throw new Error(`视频合并失败: ${e.stderr || e.message}`)
    } finally {
      try { execSync(`del "${listFile}"`) } catch {}
    }
  },
}

/**
 * 图片处理工具
 */
export const imageTool: ToolDef = {
  name: 'image_process',
  description: '图片处理：调整大小、裁剪、格式转换。需要安装 Python + Pillow 库。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        description: '操作：resize（调整大小）、crop（裁剪）、convert（格式转换）',
        enum: ['resize', 'crop', 'convert'],
      },
      inputPath: { type: 'string', description: '输入图片路径' },
      outputPath: { type: 'string', description: '输出图片路径' },
      width: { type: 'number', description: '目标宽度（resize/crop）' },
      height: { type: 'number', description: '目标高度（resize/crop）' },
      format: { type: 'string', description: '目标格式（convert），如 PNG、JPEG、WEBP' },
    },
    required: ['action', 'inputPath', 'outputPath'],
  },
  handler: async (args) => {
    const action = args.action as string
    const inputPath = args.inputPath as string
    const outputPath = args.outputPath as string
    const width = args.width as number
    const height = args.height as number
    const format = (args.format as string) || 'PNG'

    if (!existsSync(inputPath)) throw new Error(`图片不存在: ${inputPath}`)

    let pythonCode = `
from PIL import Image
img = Image.open("${inputPath.replace(/\\/g, '\\\\')}")
`

    switch (action) {
      case 'resize':
        pythonCode += `img = img.resize((${width || 800}, ${height || 600}), Image.LANCZOS)\n`
        break
      case 'crop':
        pythonCode += `img = img.crop((0, 0, ${width || 800}, ${height || 600}))\n`
        break
      case 'convert':
        pythonCode += `img = img.convert('RGB')\n`
        break
    }

    pythonCode += `img.save("${outputPath.replace(/\\/g, '\\\\')}", "${format}")\n`
    pythonCode += `print("图片已处理: ${outputPath}")\n`

    const tmpScript = `${outputPath}.img.py`
    const { writeFile } = await import('fs/promises')
    await writeFile(tmpScript, pythonCode, 'utf-8')

    try {
      const output = execSync(`python "${tmpScript}"`, { encoding: 'utf-8', timeout: 60000 })
      return output
    } catch (e: any) {
      throw new Error(`图片处理失败: ${e.stderr || e.message}`)
    } finally {
      try { execSync(`del "${tmpScript}"`) } catch {}
    }
  },
}
