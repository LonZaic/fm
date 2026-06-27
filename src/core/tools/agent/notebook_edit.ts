// ============================================================
// cc/notebook_edit.ts — Jupyter Notebook 单元格编辑
// ============================================================
import type { ToolDef } from '../../types.js'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

export const notebookEditTool: ToolDef = {
  name: 'notebook_edit',
  description: '编辑 Jupyter Notebook (.ipynb) 的单元格。支持 insert/update/delete cell，可指定 cell index。',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '.ipynb 文件路径' },
      cell_index: { type: 'number', description: '单元格索引（0-based）' },
      cell_type: { type: 'string', enum: ['code', 'markdown', 'raw'], description: '单元格类型' },
      source: { type: 'string', description: '单元格内容（字符串或字符串数组）' },
      edit_mode: { type: 'string', enum: ['insert', 'update', 'delete'], description: 'insert=新增，update=修改，delete=删除' },
    },
    required: ['path', 'edit_mode'],
  },
  handler: async (args: Record<string, unknown>) => {
    const path = String(args.path || '')
    const mode = String(args.edit_mode || 'update') as 'insert' | 'update' | 'delete'
    const idx = Number(args.cell_index ?? 0)
    if (!path || !path.endsWith('.ipynb')) {
      return JSON.stringify({ ok: false, error: 'path 必须是 .ipynb 文件' })
    }
    if (!existsSync(path)) {
      return JSON.stringify({ ok: false, error: '文件不存在' })
    }
    try {
      const nb = JSON.parse(readFileSync(path, 'utf-8'))
      if (!Array.isArray(nb.cells)) nb.cells = []
      const cellType = (args.cell_type === 'markdown' || args.cell_type === 'raw') ? args.cell_type : 'code'
      const source = String(args.source || '').split('\n').map((l, i, arr) => i < arr.length - 1 ? l + '\n' : l)

      if (mode === 'insert') {
        nb.cells.splice(idx, 0, { cell_type: cellType, source, metadata: {} })
      } else if (mode === 'update') {
        if (idx >= nb.cells.length) return JSON.stringify({ ok: false, error: `cell_index ${idx} 超出范围 (${nb.cells.length})` })
        nb.cells[idx] = { ...nb.cells[idx], cell_type: cellType, source }
      } else if (mode === 'delete') {
        if (idx < nb.cells.length) nb.cells.splice(idx, 1)
      }
      writeFileSync(path, JSON.stringify(nb, null, 1), 'utf-8')
      return JSON.stringify({ ok: true, cells: nb.cells.length, mode, index: idx })
    } catch (e: any) {
      return JSON.stringify({ ok: false, error: e?.message || String(e) })
    }
  },
}
