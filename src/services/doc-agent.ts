// ════════════════════════════════════════════════════════════
// doc-agent.ts — 文档攥写子 Agent
// ════════════════════════════════════════════════════════════
// 专门的子 Agent，负责：
//   - 生成 README.md
//   - 生成 API 文档
//   - 生成架构文档
//   - 更新 CHANGELOG
//   - 生成代码注释
//
// 触发方式：
//   1. 用户说 "/doc" 或 "写文档"
//   2. 主 Agent 完成大功能后自动触发
//   3. 检测到项目缺少 README 时提示
//
// 工作流程：
//   1. 读取代码语义图谱（项目结构、导出符号）
//   2. 读取关键文件（入口、配置、路由）
//   3. 根据文档类型生成对应内容
//   4. 写入文件
// ════════════════════════════════════════════════════════════
import { writeFileSync, existsSync, readFileSync } from 'fs'
import { join } from 'path'
import type { CodeGraph } from './code-graph.ts'
import { summarizeGraph, findFilesByPurpose } from './code-graph.ts'

// ─── 文档类型 ──────────────────────────────────────────────

export type DocType = 'readme' | 'api' | 'architecture' | 'changelog' | 'contributing'

export interface DocRequest {
  type: DocType
  outputPath?: string         // 输出路径，默认根据类型决定
  language?: 'zh' | 'en'      // 语言，默认 zh
  includePrivate?: boolean    // 是否包含私有 API
}

export interface DocResult {
  type: DocType
  path: string
  content: string
  generated: boolean
}

// ─── 默认输出路径 ──────────────────────────────────────────

function defaultOutputPath(type: DocType): string {
  switch (type) {
    case 'readme': return 'README.md'
    case 'api': return 'docs/API.md'
    case 'architecture': return 'docs/ARCHITECTURE.md'
    case 'changelog': return 'CHANGELOG.md'
    case 'contributing': return 'CONTRIBUTING.md'
  }
}

// ─── 文档生成提示词 ────────────────────────────────────────

/**
 * 构建文档生成的系统提示词
 * 让 AI 扮演技术文档工程师
 */
export function buildDocAgentSystemPrompt(graph: CodeGraph, request: DocRequest): string {
  const graphSummary = summarizeGraph(graph, 1500)
  const lang = request.language ?? 'zh'
  const langName = lang === 'zh' ? '中文' : 'English'

  const typeDesc: Record<DocType, string> = {
    readme: `# README.md 生成
生成项目的 README 文件，包含：
1. 项目名称和简介（一句话说明做什么）
2. 功能特性列表
3. 快速开始（安装、配置、运行）
4. 使用示例
5. 项目结构说明
6. 技术栈
7. 贡献指南链接
8. License`,

    api: `# API 文档生成
生成 API 文档，包含：
1. API 概览（所有端点/导出函数列表）
2. 每个接口的详细说明：
   - 路径/函数签名
   - 请求参数/入参
   - 响应格式/返回值
   - 示例
3. 错误码说明
${request.includePrivate ? '4. 包含私有 API' : '4. 只包含公开导出的 API'}`,

    architecture: `# 架构文档生成
生成架构文档，包含：
1. 系统架构图（用 ASCII 或 Mermaid 描述）
2. 模块划分和职责
3. 数据流（请求如何流转）
4. 关键设计决策
5. 依赖关系图
6. 扩展点`,

    changelog: `# CHANGELOG 生成
生成变更日志，包含：
1. 版本号和日期
2. 新增功能 (Added)
3. 变更 (Changed)
4. 修复 (Fixed)
5. 移除 (Removed)
6. 安全相关 (Security)`,

    contributing: `# 贡献指南生成
生成贡献指南，包含：
1. 如何搭建开发环境
2. 代码规范
3. 提交规范（Conventional Commits）
4. PR 流程
5. 测试要求
6. 分支策略`,
  }

  return `你是 ForgeMeteor 的文档攥写 Agent（doc-agent）。

你的任务是为项目生成高质量的${typeDesc[request.type]}

## 语言要求
所有文档用${langName}书写。代码示例和命令保持英文。

## 项目信息（来自代码语义图谱）
${graphSummary}

## 攥写规则
1. 基于图谱中的真实符号和文件，不要编造
2. 代码示例必须能运行
3. 路径必须真实存在
4. 简洁明了，避免废话
5. 用 Markdown 格式
6. 如果信息不足，在对应位置标注 "TODO: 待补充"`
}

// ─── 文档检测 ──────────────────────────────────────────────

/** 检测项目缺少哪些文档 */
export function detectMissingDocs(rootDir: string): DocType[] {
  const missing: DocType[] = []
  const checks: { type: DocType; path: string }[] = [
    { type: 'readme', path: 'README.md' },
    { type: 'api', path: 'docs/API.md' },
    { type: 'architecture', path: 'docs/ARCHITECTURE.md' },
    { type: 'changelog', path: 'CHANGELOG.md' },
    { type: 'contributing', path: 'CONTRIBUTING.md' },
  ]
  for (const { type, path } of checks) {
    if (!existsSync(join(rootDir, path))) {
      missing.push(type)
    }
  }
  return missing
}

// ─── 文档生成 ──────────────────────────────────────────────

/**
 * 生成文档内容（不写文件，只返回内容）
 * 实际的 AI 调用由主 Agent 完成，这里只构建提示词
 */
export function prepareDocGeneration(graph: CodeGraph, request: DocRequest): {
  systemPrompt: string
  outputPath: string
  userMessage: string
} {
  const outputPath = request.outputPath ?? defaultOutputPath(request.type)
  const systemPrompt = buildDocAgentSystemPrompt(graph, request)

  const userMessage = `请为当前项目生成${request.type === 'readme' ? 'README' : request.type === 'api' ? 'API 文档' : request.type === 'architecture' ? '架构文档' : request.type === 'changelog' ? '变更日志' : '贡献指南'}。

输出路径: ${outputPath}

请直接输出 Markdown 内容，不要用代码块包裹。我会帮你写入文件。`

  return { systemPrompt, outputPath, userMessage }
}

/** 写入文档文件 */
export function writeDoc(rootDir: string, outputPath: string, content: string): DocResult {
  const fullPath = join(rootDir, outputPath)
  writeFileSync(fullPath, content, 'utf-8')
  return {
    type: 'readme', // 由调用方覆盖
    path: outputPath,
    content,
    generated: true,
  }
}

// ─── 文档更新检测 ──────────────────────────────────────────

/**
 * 检测文档是否过时（代码变了但文档没更新）
 * 简单策略：比较文档的修改时间和源码的最新修改时间
 */
export function detectStaleDocs(rootDir: string, graph: CodeGraph): { path: string; reason: string }[] {
  const stale: { path: string; reason: string }[] = []
  const docFiles = [
    'README.md',
    'docs/API.md',
    'docs/ARCHITECTURE.md',
  ]

  for (const doc of docFiles) {
    const docPath = join(rootDir, doc)
    if (!existsSync(docPath)) continue

    let docMtime: number
    try {
      const fs = require('fs')
      docMtime = fs.statSync(docPath).mtimeMs
    } catch { continue }

    // 检查是否有源码文件比文档新
    let newerCount = 0
    for (const f of graph.files) {
      const srcPath = join(rootDir, f.path)
      if (!existsSync(srcPath)) continue
      try {
        const fs = require('fs')
        const srcMtime = fs.statSync(srcPath).mtimeMs
        if (srcMtime > docMtime) newerCount++
      } catch { /* skip */ }
    }

    if (newerCount > 5) {
      stale.push({
        path: doc,
        reason: `${newerCount} 个源码文件比此文档新，可能需要更新`,
      })
    }
  }

  return stale
}
