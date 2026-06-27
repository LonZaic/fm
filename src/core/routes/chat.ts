// ============================================================
// POST /api/chat — SSE 流式聊天端点
// ============================================================
// 这是整个项目的"心脏"。
// 前端发来一条消息 → 这个处理器接管一切:
//   1. 特殊命令处理 (/allowall, /memory)
//   2. 创建 SSE 流 → 实时推送给前端
//   3. 调用 runMainAgent() → 启动 AI Agent 循环
//   4. 通过回调函数把 Agent 的每一步动作转成 SSE 事件
//   5. 处理上下文接力 → 自动续接
//   6. 持久化会话 → 保存到 SQLite
//
// SSE (Server-Sent Events) 格式:
//   event: 事件类型\n
//   data: JSON 数据\n\n
// 前端通过 EventSource/fetch 读取这个流
// ============================================================
import { runMainAgent } from '../agent/main.js'
import { getSessionContext, hydrateSession } from '../session-context.js'
import { saveSession } from '../session.js'
import { autoRelay } from '../agent/relay.js'
import { getEpisodeStats, getAllEpisodes } from '../agent/episodic.js'
import { setAgentEventEmitter, setCurrentSessionId } from '../tools/index.js'
import { startLoopCheck, stopLoopCheck } from '../agent/loopcheck.js'
import * as coordinator from '../session/run-coordinator.js'
import { bumpEpoch } from '../session/context-epoch.js'
import { maybeAutoCompact } from '../session/compaction.js'
import { isAutoCompactEnabled } from '../../commands/compact.ts'
import { writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'

/** CORS 头 — 允许前端跨域访问 */
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/**
 * 构建一条 SSE 事件
 *
 * SSE 格式:
 *   event: <事件名>\n
 *   data: <JSON>\n\n
 *
 * 例如:
 *   event: text\n
 *   data: {"delta":"你好"}\n\n
 */
function sseEvent(event: string, data: any): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** 保存当前会话 checkpoint，支持长任务隔天续接 */
async function saveCheckpoint(sessionId: string, handoff: any): Promise<string> {
  const dir = join(process.cwd(), '.forgemeteor', 'checkpoints')
  if (!existsSync(dir)) await mkdir(dir, { recursive: true })
  const path = join(dir, `${sessionId}.${Date.now()}.json`)
  await writeFile(path, JSON.stringify({
    sessionId,
    savedAt: Date.now(),
    handoff,
  }, null, 2), 'utf-8')
  return path
}

// ─── Prefrontend 状态 ──────────────────────────────────────
// 每个会话的 prefrontend 选择 + 上次生成的预览 HTML
// 用于 /prefrontend_refine 时基于上次结果调整
interface PrefrontendState {
  selections: Record<string, string>  // 用户的选择（风格/色系/布局/字体/...）
  customText: string                   // 用户自定义补充文字
  lastHtml: string                     // 上次生成的预览 HTML
}
const prefrontendStates = new Map<string, PrefrontendState>()

/**
 * 构建 prefrontend 预览生成提示词
 * 把用户的选择转成给 AI 的指令
 */
function buildPrefrontendPrompt(state: PrefrontendState, refineText?: string): string {
  const s = state.selections
  const parts: string[] = []
  if (s.style) parts.push(`视觉风格: ${s.style}`)
  if (s.colorScheme) parts.push(`配色方案: ${s.colorScheme}`)
  if (s.layout) parts.push(`布局结构: ${s.layout}`)
  if (s.typography) parts.push(`字体排版: ${s.typography}`)
  if (s.density) parts.push(`信息密度: ${s.density}`)
  if (s.theme) parts.push(`明暗主题: ${s.theme}`)
  if (s.componentStyle) parts.push(`组件风格: ${s.componentStyle}`)
  if (state.customText) parts.push(`用户补充说明: ${state.customText}`)
  if (refineText) parts.push(`本次调整要求: ${refineText}`)

  return `你是一位资深前端设计工程师。根据以下设计需求，生成一个完整的单文件 HTML 预览页面，用于向用户展示最终的视觉风格。

${parts.map((p, i) => `${i + 1}. ${p}`).join('\n')}

严格要求:
1. 输出一个完整的 HTML 文件，包含 <!DOCTYPE html>、<html>、<head>、<body>
2. 所有 CSS 必须内联在 <style> 标签中，不要用外部链接
3. 页面内容: 一个典型的应用主界面（含顶栏、侧边栏、主内容区、卡片、表单、按钮、列表等常见组件），充分体现所选风格
4. 内容用真实的示例数据（如"项目名称"、"用户名"等），不要用 Lorem Ipsum
5. 不要用 JavaScript，纯 HTML+CSS 静态预览
6. 不要用任何外部 CDN 或图片链接，图标用内联 SVG
7. 只输出 HTML 代码本身，不要输出任何解释文字、不要 markdown 代码围栏
8. 风格必须严格匹配上述需求，这是给用户确认风格的预览

直接输出 HTML：`
}

/**
 * 从 AI 响应中提取 HTML
 * AI 可能把 HTML 包在 ```html ``` 围栏里，需要剥离
 */
function extractHtml(text: string): string {
  let html = text.trim()
  // 剥离 markdown 代码围栏
  const fenceMatch = html.match(/```(?:html)?\s*\n([\s\S]*?)\n```/)
  if (fenceMatch) html = fenceMatch[1].trim()
  // 确保以 <!DOCTYPE 或 <html 开头
  const docIdx = html.toLowerCase().indexOf('<!doctype')
  const htmlIdx = html.toLowerCase().indexOf('<html')
  const cutIdx = Math.min(
    docIdx >= 0 ? docIdx : Infinity,
    htmlIdx >= 0 ? htmlIdx : Infinity,
  )
  if (cutIdx !== Infinity) html = html.slice(cutIdx)
  return html
}

/**
 * 聊天请求处理器
 *
 * @param req HTTP 请求
 * @param api LLM 客户端 ({ chat, streamChat })
 * @returns SSE 流式响应
 */
export async function chatHandler(req: Request, api: any): Promise<Response> {
  // ── 1. 解析请求 ────────────────────────────────────────
  const body = await req.json() as { sessionId: string; message: string }
  let { sessionId, message } = body

  // 参数校验
  if (!sessionId || !message) {
    return new Response(JSON.stringify({ error: '缺少 sessionId 或 message' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...cors },
    })
  }

  // 从内存/数据库恢复会话上下文
  const ctx = await hydrateSession(sessionId)

  // ════════════════════════════════════════════════
  // 2. 特殊命令处理（不需要调用 AI）
  // ════════════════════════════════════════════════

  // ── /loopcheck — 开启守护监听模式 ──
  // 启动后台 Agent 定时检查项目（构建/测试/lint），发现问题自动修复
  if (message.trim() === '/loopcheck') {
    const started = startLoopCheck(sessionId, api)
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('text', {
          delta: started
            ? '已开启 LoopCheck 守护模式。后台 Agent 将每 90 秒自动检查项目（构建/测试/lint），发现问题立即修复。实时进度显示在下方。输入 /closeloopcheck 关闭。'
            : 'LoopCheck 已在运行中。输入 /closeloopcheck 关闭。',
        })))
        controller.enqueue(encoder.encode(sseEvent('loopcheck_status', { active: true })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /closeloopcheck — 关闭守护监听模式 ──
  if (message.trim() === '/closeloopcheck') {
    stopLoopCheck(sessionId)
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('text', {
          delta: '已关闭 LoopCheck 守护模式。后台检查已停止。',
        })))
        controller.enqueue(encoder.encode(sseEvent('loopcheck_status', { active: false })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /prefrontend — 开启前端风格预选 ──
  // 通知前端弹出选择框（风格/色系/布局/字体等）
  if (message.trim() === '/prefrontend') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('prefrontend_open', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /prefrontend_submit <JSON> — 用户提交选择，生成预览 ──
  // 前端把用户的选择（含自定义文字）以 JSON 发来，后端调 AI 生成预览 HTML
  if (message.trim().startsWith('/prefrontend_submit ')) {
    const payload = message.trim().slice('/prefrontend_submit '.length)
    let selections: Record<string, string> = {}
    let customText = ''
    try {
      const parsed = JSON.parse(payload)
      selections = parsed.selections || {}
      customText = parsed.customText || ''
    } catch {
      // 解析失败 → 用原始文本当 customText
      customText = payload
    }

    const state: PrefrontendState = {
      selections,
      customText,
      lastHtml: '',
    }
    prefrontendStates.set(sessionId, state)

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: any) => controller.enqueue(encoder.encode(sseEvent(event, data)))
        try {
          send('prefrontend_loading', { status: '正在生成风格预览…' })
          const prompt = buildPrefrontendPrompt(state)
          const resp = await api.chat({
            model: '',
            system: '你是前端设计专家，擅长把抽象的风格描述转化为具体的视觉实现。',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 8000,
          })
          const html = extractHtml(resp.text)
          state.lastHtml = html
          send('prefrontend_preview', { html })
        } catch (e: any) {
          send('prefrontend_error', { message: e?.message || String(e) })
        } finally {
          send('done', { messages: [], contextUsage: 0 })
          controller.close()
        }
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /prefrontend_refine <文字> — 用户要调整，重新生成预览 ──
  if (message.trim().startsWith('/prefrontend_refine ')) {
    const refineText = message.trim().slice('/prefrontend_refine '.length)
    const state = prefrontendStates.get(sessionId)
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: any) => controller.enqueue(encoder.encode(sseEvent(event, data)))
        if (!state) {
          send('prefrontend_error', { message: '没有可调整的预览，请先 /prefrontend 重新选择。' })
          send('done', { messages: [], contextUsage: 0 })
          controller.close()
          return
        }
        try {
          send('prefrontend_loading', { status: '正在根据你的反馈调整预览…' })
          const prompt = buildPrefrontendPrompt(state, refineText)
          const resp = await api.chat({
            model: '',
            system: '你是前端设计专家，擅长把抽象的风格描述转化为具体的视觉实现。用户对上次的预览提出了调整意见，请据此重新生成。',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 8000,
          })
          const html = extractHtml(resp.text)
          state.lastHtml = html
          send('prefrontend_preview', { html })
        } catch (e: any) {
          send('prefrontend_error', { message: e?.message || String(e) })
        } finally {
          send('done', { messages: [], contextUsage: 0 })
          controller.close()
        }
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /prefrontend_confirm — 用户确认风格，正式开始 ──
  if (message.trim() === '/prefrontend_confirm') {
    const state = prefrontendStates.get(sessionId)
    // 把选择写入 memoryDoc.preferences，让后续开发继承这个风格
    if (state) {
      const prefParts: string[] = []
      for (const [k, v] of Object.entries(state.selections)) prefParts.push(`${k}: ${v}`)
      if (state.customText) prefParts.push(`补充: ${state.customText}`)
      ctx.memoryDoc.preferences = `【前端风格已确认】${prefParts.join(' | ')}`
    }
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('text', {
          delta: '风格已确认并记入项目记忆。现在开始按此风格进行前端开发。',
        })))
        controller.enqueue(encoder.encode(sseEvent('prefrontend_confirmed', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /prefrontend_cancel — 用户取消预选 ──
  if (message.trim() === '/prefrontend_cancel') {
    prefrontendStates.delete(sessionId)
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('prefrontend_closed', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /allowall — 开启全自动模式 ──
  if (message.trim() === '/allowall') {
    ctx.allowAll = true  // ← 核心：设置全局标志
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('text', {
          delta: '已开启全自动模式。所有命令将自动执行，不再询问确认。输入 /closeallowall 或 /noallow 关闭。',
        })))
        controller.enqueue(encoder.encode(sseEvent('allow_all', { enabled: true })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /closeallowall 或 /noallow — 关闭全自动模式 ──
  if (message.trim() === '/closeallowall' || message.trim() === '/noallow') {
    ctx.allowAll = false
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('text', {
          delta: '已关闭全自动模式，危险命令恢复确认。输入 /allowall 重新开启。',
        })))
        controller.enqueue(encoder.encode(sseEvent('allow_all', { enabled: false })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /memory — 查看情节记忆统计 ──
  if (message.trim() === '/memory') {
    const stats = getEpisodeStats()
    const recent = stats.recentEpisodes.slice(0, 5).map(e => ({
      summary: e.taskSummary,
      outcome: e.outcome,
      tags: e.tags,
      date: new Date(e.createdAt).toLocaleString('zh-CN'),
    }))
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('text', {
          delta: `情节记忆统计：总计 ${stats.total} 条 | 成功 ${stats.success} | 失败 ${stats.failure} | 部分 ${stats.partial}\n\n热门标签：${stats.topTags.join('、')}\n\n最近任务：\n${recent.map((r: any, i: number) => `${i + 1}. [${r.outcome === 'success' ? 'OK' : r.outcome === 'failure' ? 'FAIL' : 'PART'}] ${r.summary} — ${r.date}`).join('\n')}`,
        })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /showsum — 显示记忆文档 ──
  if (message.trim() === '/showsum') {
    const { loadMemoryDoc } = await import('../agent/memory.js')
    const memDoc = await loadMemoryDoc(null)  // null = 当前会话级（不读盘）
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('show_memory', {
          projectGoal: memDoc.projectGoal || '(未设定)',
          techStack: memDoc.techStack || '(未设定)',
          userWarnings: memDoc.userWarnings,
          pastMistakes: memDoc.pastMistakes,
          preferences: memDoc.preferences || '(未设定)',
          conventions: memDoc.conventions,
          importantContext: memDoc.importantContext || '(无)',
          updatedAt: new Date(memDoc.updatedAt).toLocaleString('zh-CN'),
        })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /closeshowsum — 关闭记忆文档显示 ──
  if (message.trim() === '/closeshowsum') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('hide_memory', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /showeps — 显示情节记忆 ──
  if (message.trim() === '/showeps') {
    const { getEpisodeStats } = await import('../agent/episodic.js')
    const stats = getEpisodeStats()
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('show_episodes', {
          total: stats.total,
          success: stats.success,
          failure: stats.failure,
          partial: stats.partial,
          topTags: stats.topTags,
          recent: stats.recentEpisodes.slice(0, 10).map(e => ({
            summary: e.taskSummary,
            outcome: e.outcome,
            tags: e.tags,
            lessons: e.lessons,
            date: new Date(e.createdAt).toLocaleString('zh-CN'),
          })),
        })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /closeeps — 关闭情节记忆显示 ──
  if (message.trim() === '/closeeps') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('hide_episodes', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /showplan — 显示当前计划 ──
  if (message.trim() === '/showplan') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('show_plan', {
          plan: ctx.plan ? {
            title: ctx.plan.title,
            steps: ctx.plan.steps.map(s => ({
              description: s.description,
              status: s.status,
            })),
          } : null,
        })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /closeplan — 关闭计划显示 ──
  if (message.trim() === '/closeplan') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('hide_plan', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /closeall — 关闭所有信息面板 ──
  if (message.trim() === '/closeall') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('hide_memory', {})))
        controller.enqueue(encoder.encode(sseEvent('hide_episodes', {})))
        controller.enqueue(encoder.encode(sseEvent('hide_plan', {})))
        controller.enqueue(encoder.encode(sseEvent('hide_mcp', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /checkpoints — 列出所有已保存的 checkpoint ──
  if (message.trim() === '/checkpoints') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const dir = join(process.cwd(), '.forgemeteor', 'checkpoints')
          const files: Array<{ sessionId: string; savedAt: number; summary: string }> = []
          if (existsSync(dir)) {
            const { readdir, readFile: fsReadFile } = await import('fs/promises')
            const entries = await readdir(dir)
            for (const entry of entries) {
              if (entry.endsWith('.json')) {
                const raw = await fsReadFile(join(dir, entry), 'utf-8')
                const data = JSON.parse(raw)
                files.push({
                  sessionId: data.sessionId || entry.replace('.json', ''),
                  savedAt: data.savedAt || 0,
                  summary: data.handoff?.conversationSummary || '(无摘要)',
                })
              }
            }
          }
          files.sort((a, b) => b.savedAt - a.savedAt)
          controller.enqueue(encoder.encode(sseEvent('text', {
            delta: files.length === 0
              ? '没有已保存的 checkpoint。使用 /checkpoint 手动保存。'
              : `Checkpoints（${files.length} 个）：\n${files.map((f, i) => `${i + 1}. \`${f.sessionId}\` — ${f.summary.slice(0, 80)} — ${new Date(f.savedAt).toLocaleString('zh-CN')}`).join('\n')}\n\n输入 /resume <sessionId> 恢复。`,
          })))
        } catch (e: any) {
          controller.enqueue(encoder.encode(sseEvent('error', { message: e.message || String(e) })))
        }
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /resume <sessionId> — 从 checkpoint 恢复会话 ──
  if (message.trim().startsWith('/resume')) {
    const targetSessionId = message.trim().slice('/resume'.length).trim()
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const dir = join(process.cwd(), '.forgemeteor', 'checkpoints')
          let handoff: any = null
          if (existsSync(dir)) {
            const { readdir: rd2, readFile: rf2 } = await import('fs/promises')
            const entries = await rd2(dir)
            for (const entry of entries) {
              if (!entry.endsWith('.json')) continue
              const raw = await rf2(join(dir, entry), 'utf-8')
              const data = JSON.parse(raw)
              if (data.sessionId === targetSessionId || entry.replace('.json', '') === targetSessionId) {
                handoff = data.handoff
                break
              }
            }
          }
          if (!handoff) {
            controller.enqueue(encoder.encode(sseEvent('error', { message: `未找到 checkpoint: ${targetSessionId}` })))
            controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
            controller.close()
            return
          }

          // 触发前端 load checkpoint → 实际恢复由前端执行
          controller.enqueue(encoder.encode(sseEvent('load_checkpoint', {
            handoff,
            sessionId: targetSessionId,
          })))
          controller.enqueue(encoder.encode(sseEvent('text', {
            delta: `已加载 checkpoint: ${targetSessionId}\n摘要: ${handoff.conversationSummary || '(无)'}\n\n输入任意消息继续工作。`,
          })))
        } catch (e: any) {
          controller.enqueue(encoder.encode(sseEvent('error', { message: e.message || String(e) })))
        }
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /mcp 或 /mcp_list — 打开 MCP 工具库面板 ──
  if (message.trim() === '/mcp' || message.trim() === '/mcp_list') {
    const { getMcpCatalog } = await import('../mcp/registry.js')
    const tools = getMcpCatalog()
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('show_mcp', {
          tools,
          total: tools.length,
          installedCount: tools.filter(t => t.installed).length,
        })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors },
    })
  }

  // ── /mcp_add <name> — 安装一个工具 ──
  if (message.trim().startsWith('/mcp_add')) {
    const name = message.trim().slice('/mcp_add'.length).trim()
    if (!name) {
      const encoder = new TextEncoder()
      const stream = new ReadableStream({
        async start(controller) {
          const { getMcpCatalog } = await import('../mcp/registry.js')
          const catalog = getMcpCatalog()
          const available = catalog.filter(t => !t.installed).map(t => t.name).join('、')
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `用法: /mcp_add <工具名>\n\n可安装: ${available || '(无)'}` })))
          controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors } })
    }
    const { installMcpTool, getMcpCatalog } = await import('../mcp/registry.js')
    const { registerTool } = await import('../tools/index.js')
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const tool = await installMcpTool(name)
        if (tool) {
          registerTool(tool)
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `已安装: \`${tool.name}\`` })))
          // 刷新面板
          const catalog = getMcpCatalog()
          controller.enqueue(encoder.encode(sseEvent('show_mcp', { tools: catalog, total: catalog.length, installedCount: catalog.filter(t => t.installed).length })))
        } else {
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `安装失败: "${name}" 不存在、已安装、或文件格式不正确。` })))
        }
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors } })
  }

  // ── /mcp_del <name> — 卸载一个工具 ──
  if (message.trim().startsWith('/mcp_del')) {
    const name = message.trim().slice('/mcp_del'.length).trim()
    if (!name) {
      const encoder = new TextEncoder()
      const stream = new ReadableStream({
        async start(controller) {
          const { getMcpCatalog } = await import('../mcp/registry.js')
          const catalog = getMcpCatalog()
          const removable = catalog.filter(t => t.installed).map(t => t.name).join('、')
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `用法: /mcp_del <工具名>\n\n可卸载: ${removable || '(无)'}` })))
          controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors } })
    }
    const { uninstallMcpTool, getMcpCatalog } = await import('../mcp/registry.js')
    const { unregisterRuntimeTool } = await import('../tools/index.js')
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const ok = uninstallMcpTool(name)
        if (ok) {
          unregisterRuntimeTool(name) // 从全局工具注册表移除
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `已卸载: \`${name}\`` })))
          const catalog = getMcpCatalog()
          controller.enqueue(encoder.encode(sseEvent('show_mcp', { tools: catalog, total: catalog.length, installedCount: catalog.filter(t => t.installed).length })))
        } else {
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `卸载失败: "${name}" 未安装。` })))
        }
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors } })
  }

  // ── /closemcp — 关闭 MCP 面板 ──
  if (message.trim() === '/closemcp') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent('hide_mcp', {})))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', ...cors } })
  }

  // ── /security — 安全报告 ──
  if (message.trim() === '/security') {
    const { isReadonlyMode, scanCommandRisk, BackupManager } = await import('../tools/safety.js')
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const readonly = isReadonlyMode()
        const lines: string[] = [
          `安全状态报告：`,
          ``,
          `- 只读模式：${readonly ? '开启（禁止写入和命令执行）' : '关闭'}`,
          `- 危险命令扫描：开启（${14} 条危险模式 + ${5} 条警告模式）`,
          `- 文件备份：开启（写入前自动备份）`,
        ]
        // 备份统计
        try {
          const backups = await BackupManager.list()
          const totalSize = backups.reduce((s: number, b: any) => s + (b.size || 0), 0)
          lines.push(`- 备份文件数: ${backups.length} 个 (总计 ${Math.round(totalSize / 1024)}KB)`)
          if (backups.length > 0) {
            const recent = backups.slice(-3).map((b: any) => `  - \`${b.name}\` (${new Date(b.time).toLocaleString('zh-CN')})`).join('\n')
            lines.push(`- 最近备份:\n${recent}`)
          }
        } catch {
          lines.push(`- 备份文件数: 无法读取`)
        }
        lines.push(``)
        lines.push(`输入 \`/security clean\` 清理超过 7 天的旧备份。`)

        controller.enqueue(encoder.encode(sseEvent('text', { delta: lines.join('\n') })))
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /security clean — 清理旧备份 ──
  if (message.trim() === '/security clean') {
    const { BackupManager } = await import('../tools/safety.js')
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const count = await BackupManager.cleanup(7)
          controller.enqueue(encoder.encode(sseEvent('text', { delta: `已清理 ${count} 个超过 7 天的旧备份文件。` })))
        } catch (e: any) {
          controller.enqueue(encoder.encode(sseEvent('error', { message: e.message || String(e) })))
        }
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ── /checkpoint — 手动保存当前上下文状态 ──
  if (message.trim() === '/checkpoint') {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const { createHandoffPackage } = await import('../agent/relay.js')
          const { loadMemoryDoc } = await import('../agent/memory.js')
          const memoryDoc = await loadMemoryDoc(null)  // null = 当前会话级
          const handoff = await createHandoffPackage(
            api,
            ctx.messages,
            ctx.plan,
            memoryDoc,
          )
          const path = await saveCheckpoint(sessionId, handoff)
          controller.enqueue(encoder.encode(sseEvent('text', {
            delta: `已保存 checkpoint: ${path}\n摘要: ${handoff.conversationSummary}`,
          })))
          controller.enqueue(encoder.encode(sseEvent('checkpoint_saved', { path, summary: handoff.conversationSummary })))
        } catch (e: any) {
          controller.enqueue(encoder.encode(sseEvent('error', { message: e.message || String(e) })))
        }
        controller.enqueue(encoder.encode(sseEvent('done', { messages: [], contextUsage: 0 })))
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...cors,
      },
    })
  }

  // ════════════════════════════════════════════════
  // 3. 正常聊天流程
  // ════════════════════════════════════════════════

  // 创建中断控制器 — 用户点停止时触发
  const abortController = new AbortController()
  ctx.abortController = abortController

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      // send() 函数 — 把事件写入 SSE 流
      const send = (event: string, data: any) => {
        controller.enqueue(encoder.encode(sseEvent(event, data)))
      }

      // 连接子 Agent 事件 → SSE（子Agent的进度直接推给前端）
      setAgentEventEmitter(send)
      // 设置当前会话 ID(供 spawn_agent 做 epoch 过期检测)
      setCurrentSessionId(sessionId)

      // SSE心跳：每30秒发注释，防止长工具执行时连接超时
      const heartbeat = setInterval(() => {
        try { controller.enqueue(encoder.encode(': heartbeat\n\n')) } catch { /* ignore */ }
      }, 30_000)

      try {
        // ── 调用核心 Agent(经协调器串行化,防同会话并发)──
        const result = await coordinator.run(sessionId, async (coordSignal) => {
          // 协调器中断 → 联动本地 abortController(abort 路由仍走 ctx.abortController,
          // 协调器 interrupt 也会经此联动让 runMainAgent 收到 signal.abandoned)
          if (coordSignal.aborted) abortController.abort()
          else coordSignal.addEventListener('abort', () => abortController.abort(), { once: true })
          return runMainAgent(
            api,       // LLM 客户端
          message,   // 用户消息
          {
            messages: ctx.messages,    // 对话历史
            plan: ctx.plan,            // 当前计划
            memoryDoc: ctx.memoryDoc,  // 记忆文档
          },
          {
            // ══════════════════════════════════════════
            // 回调函数 — 把 Agent 的每一步动作转成 SSE 事件
            // 前端通过这些事件实时更新 UI
            // ══════════════════════════════════════════

            /** AI 输出文本 → 前端逐字显示 (kind: text|reasoning|system) */
            onStream: (text: string, kind?: string) => {
              if (kind === 'reasoning') {
                send('reasoning', { delta: text })
              } else if (kind === 'system') {
                send('system', { delta: text })
              } else {
                send('text', { delta: text })
              }
            },

            /** AI 开始执行工具 → 前端显示工具调用状态 */
            onToolStart: (tc: any) => {
              send('tool_start', {
                toolCallId: tc.id,
                name: tc.name,
                args: tc.args,
              })
              // 同时发送 agent_step 事件 → 驱动前端的 Agent 树
              const stepDetail =
                tc.name === 'read_file' ? (tc.args?.path || '') :
                tc.name === 'glob' ? (tc.args?.pattern || '') :
                tc.name === 'grep' || tc.name === 'search' ? (tc.args?.pattern || '') :
                tc.name === 'spawn_agent' ? '派生子Agent...' :
                tc.name === 'run_command' || tc.name === 'bash' ? ((tc.args?.command || '').slice(0, 40)) :
                tc.name === 'write_file' ? (tc.args?.path || '') : ''
              send('agent_step', {
                id: 'main-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
                agentId: 'main',
                tool: tc.name,
                detail: stepDetail,
                status: 'running',
                time: Date.now(),
              })
            },

            /** 工具执行完成 → 前端标记完成/失败 */
            onToolEnd: (tr: any) => {
              send('tool_end', {
                toolCallId: tr.toolCallId,
                output: tr.output,
                isError: tr.isError,
              })
              send('agent_step_done', {
                tool: tr.toolCallId,
                ok: !tr.isError,
                time: Date.now(),
              })
            },

            /**
             * 权限请求 — 工具需要用户批准才能执行
             *
             * 流程:
             *   1. 如果 ctx.allowAll = true → 直接返回 true（跳过）
             *   2. 否则 → 创建 Promise → 把 resolve 存入 pendingPermissions
             *   3. 发送 permission_required SSE 事件 → 前端弹窗
             *   4. 用户点同意/拒绝 → POST /api/permission → resolve(true/false)
             */
            onPermission: async (tc: any, tool: any): Promise<boolean> => {
              if (ctx.allowAll) return true  // 全自动模式 → 跳过

              const permId = `perm-${Date.now()}`
              return new Promise((resolve) => {
                ctx.pendingPermissions.set(permId, { resolve, toolCall: tc })
                // 权限框只显示工具一句话摘要，不显示完整 description（避免冗长）
                const fullDesc = tool.description || `执行 ${tc.name}`
                const summary = fullDesc.split('\n')[0].slice(0, 80)  // 第一行，最多80字
                send('permission_required', {
                  id: permId,
                  toolName: tc.name,
                  description: summary,
                  details: JSON.stringify(tc.args).slice(0, 200),
                })
              })
            },

            /** 上下文接力 → 前端显示进度 */
            onRelay: (handoff: any) => {
              send('relay', {
                handoff: {
                  conversationSummary: handoff.conversationSummary,
                  tokenCount: handoff.tokenCount,
                },
                initialContext: handoff.tokenCount
                  ? Math.round((handoff.tokenCount / 200000) * 100)
                  : 40,
              })
            },

            /** 计划步骤更新 → 前端刷新计划面板 */
            onPlanStep: (plan: any) => {
              send('step_update', { plan })
            },

            /** 上下文使用率更新 → 前端更新进度条 */
            onContext: (usage: number, round: number) => {
              send('context', { usage: Math.min(usage, 100), round, isRelaying: false })
            },

            /** 追踪事件 → 调试用 */
            onTrace: (event: string, data: any) => {
              send('trace', { event, data })
            },

            /** 记忆Agent状态 → 前端显示写入进度 */
            onMemoryStatus: (status: 'start' | 'done', summary?: string) => {
              send('agent_status', { type: 'memory', status, summary })
            },

            // 传入中断信号
            signal: abortController.signal,
          },
          )
        }, message.slice(0, 40))

        // ── 4. 更新会话状态 ─────────────────────────

        if (result.messages.length > 0) {
          ctx.messages.push(...result.messages)
          // 会话状态变更 → 推进 epoch(让正在跑的子 agent 感知到过期)
          bumpEpoch(sessionId)
        }
        if (result.plan) {
          ctx.plan = result.plan
          send('plan_generated', { plan: result.plan })
          bumpEpoch(sessionId)
        }
        if (result.memoryDoc) {
          ctx.memoryDoc = result.memoryDoc
        }

        send('context', { usage: result.contextUsage, isRelaying: false })

        // ── 4.5 自动压缩(超阈值且 /compact auto on)──
        // 与 relay(70%)互补: relay 先接力,若仍超 80% 再压缩
        if (isAutoCompactEnabled() && !abortController.signal.aborted && result.contextUsage >= 80) {
          try {
            const compacted = await maybeAutoCompact(sessionId, ctx, result.contextUsage, {
              signal: abortController.signal,
              onProgress: (percent, text) => send('system', { delta: `[compact] ${Math.round(percent)}% ${text}\n` }),
            })
            if (compacted) {
              send('system', { delta: '[compact] 已自动压缩上下文\n' })
              send('context', { usage: 30, isRelaying: false })
            }
          } catch {
            // 自动压缩失败不影响主流程
          }
        }

        // ════════════════════════════════════════════
        // 5. 上下文接力处理
        // ════════════════════════════════════════════
        if (result.relay?.autoRelayed && result.relay.handoff) {
          // 自动保存 checkpoint，支持长任务续接
          try {
            await saveCheckpoint(sessionId, result.relay.handoff)
          } catch {
            // checkpoint 保存失败不影响接力流程
          }

          // 构建压缩后的新消息列表
          const newMessages = autoRelay(result.relay.handoff)

          // 替换 ctx.messages: 保留系统消息 + 注入接力提示词 + 压缩消息
          ctx.messages = [
            // 保留记忆相关的系统消息
            ...ctx.messages.filter(m => m.role === 'system' && m.content.includes('记忆')),
            // 接力提示词（给新 AI 实例的"说明书"）
            {
              id: `handoff-sys-${Date.now()}`,
              role: 'system',
              content: result.relay.handoff.systemPrompt,
              timestamp: Date.now(),
            },
            // 接力通知（UI 分隔线）
            {
              id: `handoff-notify-${Date.now()}`,
              role: 'system',
              content: `---\n## 上下文接力完成\n\n对话摘要: ${result.relay.handoff.conversationSummary}\n---`,
              timestamp: Date.now(),
            },
            // 压缩后的消息
            ...newMessages.filter(m => m.role !== 'system').map(m => ({
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              role: m.role as 'user' | 'assistant' | 'system',
              content: m.content,
              timestamp: Date.now(),
            })),
          ]

          send('context', {
            usage: Math.min(result.relay.initialContext, 100),
            isRelaying: false,
            relayed: true,
          })
          send('relay_done', {
            initialContext: result.relay.initialContext,
            summary: result.relay.handoff.conversationSummary,
          })

          // 持久化（记录当前项目路径，用于会话列表显示）
          await saveSession(sessionId, ctx.messages, ctx.plan, ctx.memoryDoc, undefined, process.cwd())

          // 发送 done，标记当前轮完成
          send('done', {
            messages: result.messages,
            contextUsage: result.contextUsage,
            plan: result.plan || null,
            autoRelayed: true,
          })

          // ═══ CC-style: 自动续接 ═══
          // 发送 auto_continue 事件，前端会在 500ms 后自动发送"继续"消息
          // 这样 AI 就不会中断，用户无感知
          send('auto_continue', {
            message: '继续完成未完成的工作，不要重新开始，从你停下的地方继续。',
            reason: 'relay后自动续接',
          })
          return  // 退出当前 stream
        } else {
          // ── 正常完成（无 relay）──
          await saveSession(sessionId, ctx.messages, ctx.plan, ctx.memoryDoc, undefined, process.cwd())
          send('done', {
            messages: result.messages,
            contextUsage: result.contextUsage,
            plan: result.plan || null,
            autoRelayed: false,
          })
        }
      } catch (e: any) {
        // 错误处理
        if (e.name === 'AbortError') {
          // 用户主动中断 — 这不是错误
          send('done', { messages: [], contextUsage: 0, aborted: true })
        } else {
          // 真正的错误 — 通知前端
          send('error', { message: e.message || String(e) })
        }
      } finally {
        // 清理
        clearInterval(heartbeat)
        ctx.abortController = null
        controller.close()
      }
    },
  })

  // 返回 SSE 响应
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',      // 不缓存
      'Connection': 'keep-alive',        // 保持连接
      ...cors,
    },
  })
}
