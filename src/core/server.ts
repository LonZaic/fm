// ============================================================
// ForgeMeteor（锻造流星）— Web 服务器入口
// ============================================================
// 这是整个应用的"大门"。
// 运行 `bun run src/server.ts` 就是从这里开始的。
//
// 启动流程:
//   1. 读取已保存的 AI 服务商配置（API Key 等）
//   2. 创建 API 客户端（Anthropic SDK 或 OpenAI 兼容）
//   3. 启动 HTTP 服务器（Bun.serve）
//   4. 监听 3457 端口，分发请求到各个路由处理器
//
// 路由表:
//   POST /api/chat       → 聊天核心端点（SSE 流式）
//   /api/sessions/*      → 会话 CRUD
//   /api/config          → 配置管理
//   POST /api/permission → 权限审批
//   POST /api/abort      → 中断 Agent
//   GET  /api/health     → 健康检查
//   其他 GET              → 静态文件（前端 SPA）
// ============================================================

import { getActiveProvider } from './config-store.js'   // 读取已保存的 API Key
import { createClient } from './api-client.js'           // 创建 LLM 客户端
import { chatHandler } from './routes/chat.js'           // 聊天路由
import { sessionsHandler } from './routes/sessions.js'   // 会话路由
import { projectsHandler } from './routes/projects.js'   // 项目路由
import { configHandler } from './routes/config.js'       // 配置路由
import { permissionHandler } from './routes/permission.js' // 权限路由
import { abortHandler } from './routes/abort.js'         // 中断路由
import { getSessionContext } from './session-context.js'  // 会话上下文
import { initMCPTools } from './tools/index.js'            // MCP 扩展
import { subscribeLoopCheck, unsubscribeLoopCheck } from './agent/loopcheck.js'  // LoopCheck 事件订阅
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

// ─── 服务器配置 ────────────────────────────────────────────

/** 监听端口 — 默认 3457，可通过环境变量 FORGEMETEOR_PORT 覆盖 */
const PORT = parseInt(process.env.FORGEMETEOR_PORT || '3457', 10)

/** 当前文件的目录路径（用于定位前端静态文件） */
const __dirname = dirname(fileURLToPath(import.meta.url))
/** 前端构建产物的目录: web/dist/ */
const STATIC_DIR = join(__dirname, '..', 'web', 'dist')

// ─── 启动欢迎信息 ──────────────────────────────────────────

// 可爱熊猫 logo (ASCII art)
const LOGO = `
                                                              ■■   ■■
                                                             ▓▓▓▓▓▓▓▓▓
                                                             ▓ ██ ██ ▓
                                                             ▓   █   ▓
                                                             ▓▓▓▓▓▓▓▓▓
                                                             ▐▌█▓▓▓█▐▌
                                                               █   █
`
console.log(LOGO)
console.log('🔥 ForgeMeteor · 锻造流星  v1.0.0')
console.log('─'.repeat(60))

// ─── 加载 AI 服务商配置 ───────────────────────────────────

// getActiveProvider() 从 .forgemeteor/config.json 读取
// 返回: { name, apiKey, baseURL, model, provider }
const savedProvider = await getActiveProvider()
if (savedProvider?.apiKey) {
  console.log(`🔑 已加载 ${savedProvider.name} 配置`)
} else {
  console.log('🐼 首次使用？打开浏览器后按 / 选择 AI 服务商并配置 API Key')
}
console.log(`🌐 服务器启动: http://localhost:${PORT}`)
console.log('─'.repeat(60))

// ─── 创建 API 客户端 ──────────────────────────────────────

// createClient() 内部有两个分支:
//   A. Anthropic 原生 → 用 @anthropic-ai/sdk
//   B. OpenAI 兼容   → 用 fetch() 调用 /chat/completions
// 返回: { chat(params), streamChat(async generator) }
const api = await createClient()

// ─── 加载 MCP 扩展工具 ───────────────────────────────────
const mcpCount = await initMCPTools()
if (mcpCount > 0) {
  console.log(`[MCP] 已加载 ${mcpCount} 个扩展工具`)
}

// ─── 初始化工具分组惰性加载 ───────────────────────────────
// ⚡ 按项目特征自动启用工具组，默认只加载 core 组（省 token）
import { initToolGroups, listEnabledGroups } from '../services/toolRegistry.js'
initToolGroups(process.cwd())
const enabledGroups = listEnabledGroups()
console.log(`[Tools] 已启用工具组: ${enabledGroups.join(', ')}`)

// ─── 启动 HTTP 服务器 ─────────────────────────────────────

/**
 * Bun.serve() 启动一个高性能 HTTP 服务器
 *
 * fetch(req) 是核心路由函数。
 * 每个 HTTP 请求都会进入这个函数，根据 URL path 分发到对应的处理器。
 *
 * idleTimeout: 255 秒 — SSE 长连接的最长空闲时间。
 * 配合 SSE 心跳（每30秒），实际永不超时。
 */
const server = Bun.serve({
  port: PORT,
  idleTimeout: 255, // 心跳保证连接不会真正空闲超过30秒

  /**
   * 请求分发器 — 整个后端的"路由器"
   *
   * 处理顺序:
   *   1. CORS 预检 (OPTIONS) → 直接返回允许头
   *   2. API 路由 → 匹配路径前缀
   *   3. 静态文件 → 尝试从 web/dist/ 读取
   *   4. SPA fallback → 返回 index.html（前端路由接管）
   *   5. 404 → 未匹配任何路由
   */
  async fetch(req) {
    // 解析请求 URL
    const url = new URL(req.url)
    const path = url.pathname

    // ── CORS 头（允许跨域访问）──
    // 开发时前端可能在别的端口，需要这些头
    const cors = {
      'Access-Control-Allow-Origin': '*',           // 允许任意来源
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',  // 允许的方法
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',      // 允许的请求头
    }

    // OPTIONS 预检请求 — 浏览器在跨域 POST 前会先发一个 OPTIONS
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors })
    }

    // ── API 路由 ──────────────────────────────────────────

    // POST /api/chat → 聊天核心（SSE 流式响应）
    if (path === '/api/chat' && req.method === 'POST') {
      return chatHandler(req, api)  // api 是上面创建的 LLM 客户端
    }

    // /api/sessions → 会话列表/详情/创建/删除
    if (path.startsWith('/api/sessions')) {
      return sessionsHandler(req, path)
    }

    // /api/projects → 多项目管理
    if (path.startsWith('/api/projects')) {
      return projectsHandler(req, path)
    }

    // /api/config → 获取/更新配置
    if (path === '/api/config') {
      return configHandler(req)
    }

    // POST /api/permission → 用户批准/拒绝工具执行
    if (path === '/api/permission' && req.method === 'POST') {
      return permissionHandler(req)
    }

    // POST /api/abort → 中断正在运行的 Agent
    if (path === '/api/abort' && req.method === 'POST') {
      return abortHandler(req)
    }

    // GET /api/balance → DeepSeek 账户余额
    if (path === '/api/balance') {
      const apiKey = process.env.DEEPSEEK_API_KEY || process.env.ANTHROPIC_API_KEY || ''
      try {
        const resp = await fetch('https://api.deepseek.com/user/balance', {
          headers: { 'Accept': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        })
        const data = await resp.json()
        return new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json', ...cors },
        })
      } catch {
        return new Response(JSON.stringify({ error: '获取余额失败' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json', ...cors },
        })
      }
    }

    // GET /api/health → 健康检查（前端用它判断后端是否在线）
    if (path === '/api/health') {
      return new Response(JSON.stringify({ ok: true, version: '1.0.0' }), {
        headers: { 'Content-Type': 'application/json', ...cors },
      })
    }

    // GET /api/loopcheck/stream → LoopCheck 守护事件 SSE 流
    // 前端开启 loopcheck 后建立这个长连接，实时接收后台检查事件
    if (path === '/api/loopcheck/stream' && req.method === 'GET') {
      const sessionId = url.searchParams.get('sessionId') || ''
      if (!sessionId) {
        return new Response(JSON.stringify({ error: '缺少 sessionId' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...cors },
        })
      }
      const encoder = new TextEncoder()
      const stream = new ReadableStream({
        start(controller) {
          // 订阅这个 session 的 loopcheck 事件
          const onEvent = (event: string, data: any) => {
            try {
              controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
            } catch { /* 连接已关闭 */ }
          }
          subscribeLoopCheck(sessionId, onEvent)

          // 心跳：每 30 秒发注释，防止连接超时
          const heartbeat = setInterval(() => {
            try { controller.enqueue(encoder.encode(': heartbeat\n\n')) } catch { /* ignore */ }
          }, 30_000)

          // 连接关闭时清理
          // @ts-ignore — ReadableStream 的 cancel 在 Bun 中可用
          controller.enqueue(encoder.encode(`event: loopcheck_connected\ndata: ${JSON.stringify({ sessionId })}\n\n`))

          // 返回清理函数（Bun.serve 支持 ReadableStream 的 cancel）
          // 当客户端断开时触发
          ;(controller as any).cancel = () => {
            clearInterval(heartbeat)
            unsubscribeLoopCheck(sessionId, onEvent)
          }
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

    // ── 静态文件服务 ──────────────────────────────────────
    // 尝试从 web/dist/ 目录读取文件（前端构建产物）
    // 路径 '/' 映射到 '/index.html'
    const filePath = path === '/' ? '/index.html' : path
    const file = Bun.file(STATIC_DIR + filePath)
    const exists = await file.exists()
    if (exists) {
      // 根据文件扩展名设置正确的 MIME 类型
      const ext = (filePath.split('.').pop() || '').toLowerCase()
      const mime: Record<string, string> = {
        html: 'text/html',          // .html 文件
        js: 'application/javascript', // .js 文件
        css: 'text/css',             // .css 文件
        svg: 'image/svg+xml',        // .svg 图标
        png: 'image/png',            // .png 图片
        ico: 'image/x-icon',         // .ico 图标
        woff2: 'font/woff2',         // 字体文件
        json: 'application/json',    // .json 文件
      }
      return new Response(file, {
        headers: { 'Content-Type': mime[ext] || 'application/octet-stream' },
      })
    }

    // ── SPA Fallback ─────────────────────────────────────
    // 如果请求的文件不存在，返回 index.html
    // 这是单页应用(SPA)的标准做法: 前端 Vue Router 会接管 URL 路由
    const indexFile = Bun.file(STATIC_DIR + '/index.html')
    if (await indexFile.exists()) {
      return new Response(indexFile, {
        headers: { 'Content-Type': 'text/html' },
      })
    }

    // ── 404 ──────────────────────────────────────────────
    return new Response('Not Found', { status: 404, headers: cors })
  },
})

console.log(`✅ 服务器已启动: http://localhost:${server.port}`)
