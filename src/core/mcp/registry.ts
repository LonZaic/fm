// ============================================================
// MCP 扩展注册表 — "应用商店"模式
// ============================================================
// extensions/ 目录 = MCP 工具库
// 启动时全空，用户自己 /mcp_add 安装需要的工具
// ============================================================

import type { ToolDef } from '../types.js'
import { existsSync, readdirSync } from 'fs'
import { join } from 'path'

// 已安装的工具
const installedTools: Map<string, ToolDef> = new Map()

// 缓存: 文件→ToolDef（避免重复 import）
const cachedTools: Map<string, ToolDef> = new Map()

function getExtensionsDir(): string {
  const baseDir = (typeof import.meta !== 'undefined' && (import.meta as any).dir) || process.cwd()
  return join(baseDir, 'mcp', 'extensions')
}

function scanExtensionFiles(): string[] {
  try {
    const dir = getExtensionsDir()
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter(f => f.endsWith('.ts') || f.endsWith('.js'))
      .map(f => f.replace(/\.(ts|js)$/, ''))
  } catch { return [] }
}

// ════════════════════════════════════════════════
// 工具目录（给前端面板用）
// ════════════════════════════════════════════════

export interface McpCatalogItem {
  name: string
  description: string
  params: string
  installed: boolean
}

export function getMcpCatalog(): McpCatalogItem[] {
  const seen = new Set<string>()
  const items: McpCatalogItem[] = []

  // 已安装的
  for (const t of installedTools.values()) {
    seen.add(t.name)
    items.push({
      name: t.name,
      description: t.description.split('\n')[0].slice(0, 80),
      params: t.parameters?.properties
        ? Object.keys(t.parameters.properties).join(', ')
        : '无',
      installed: true,
    })
  }

  // 库里有文件但未安装的
  for (const basename of scanExtensionFiles()) {
    const cached = cachedTools.get(basename)
    const name = cached?.name || basename
    if (seen.has(name)) continue
    seen.add(name)
    items.push({
      name,
      description: cached?.description?.split('\n')[0]?.slice(0, 80)
        || '(未加载)',
      params: cached?.parameters?.properties
        ? Object.keys(cached.parameters.properties).join(', ')
        : '?',
      installed: false,
    })
  }

  return items
}

// ════════════════════════════════════════════════
// 安装 / 卸载
// ════════════════════════════════════════════════

export async function installMcpTool(basename: string): Promise<ToolDef | null> {
  const dir = getExtensionsDir()

  for (const ext of ['.ts', '.js']) {
    const fp = join(dir, `${basename}${ext}`)
    if (!existsSync(fp)) continue

    try {
      const mod = await import(fp)
      if (mod.tool?.name && mod.tool?.handler) {
        if (installedTools.has(mod.tool.name)) return null // 已安装
        installedTools.set(mod.tool.name, mod.tool)
        cachedTools.set(basename, mod.tool)
        return mod.tool
      }
    } catch { return null }
  }
  return null
}

export function uninstallMcpTool(name: string): boolean {
  return installedTools.delete(name)
}

export function isMcpInstalled(name: string): boolean {
  return installedTools.has(name)
}

// ════════════════════════════════════════════════
// 启动: 只缓存文件，不安装任何东西
// ════════════════════════════════════════════════

export async function loadMCPExtensions(): Promise<ToolDef[]> {
  // 预缓存: 扫描所有文件但不安装
  for (const basename of scanExtensionFiles()) {
    try {
      const dir = getExtensionsDir()
      for (const ext of ['.ts', '.js']) {
        const fp = join(dir, `${basename}${ext}`)
        if (!existsSync(fp)) continue
        const mod = await import(fp)
        if (mod.tool?.name && mod.tool?.handler) {
          cachedTools.set(basename, mod.tool)
        }
      }
    } catch {}
  }

  // 返回已安装的（初次启动为空）
  return Array.from(installedTools.values())
}

// ─── 兼容旧接口 ──────────────────────────────────
export function registerDynamicTool(tool: ToolDef): boolean {
  if (installedTools.has(tool.name)) return false
  installedTools.set(tool.name, tool)
  return true
}
export function unregisterDynamicTool(name: string): boolean {
  return installedTools.delete(name)
}
export function listDynamicTools(): ToolDef[] {
  return Array.from(installedTools.values())
}
