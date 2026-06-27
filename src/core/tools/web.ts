// ============================================================
// 网络工具 — HTTP 请求、网页抓取
// ============================================================
import type { ToolDef } from '../types.js'

export const webTool: ToolDef = {
  name: 'web',
  description: `发起 HTTP 请求或抓取网页内容。用于调用 API、获取在线信息、抓取文档页面等。

## 适用场景
- 调用 REST API：GET/POST JSON 数据
- 抓取网页：获取文档、博客、GitHub 页面
- 测试端点：验证服务器是否正常运行（uvicorn 启动后 curl 验证）

## 与 web_search 的配合
- 先用 web_search 搜索找到目标 URL
- 再用 web 抓取该 URL 获取详细内容
- 不要直接用 web 调搜索引擎 — 用 web_search 工具`,
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '请求 URL' },
      method: { type: 'string', description: 'HTTP 方法，默认 GET' },
      headers: { type: 'string', description: 'JSON 格式的请求头' },
      body: { type: 'string', description: '请求体' },
    },
    required: ['url'],
  },
  handler: async (args) => {
    const url = args.url as string
    const method = ((args.method as string) || 'GET').toUpperCase()
    const headersStr = (args.headers as string) || '{}'
    const body = args.body as string | undefined

    let headers: Record<string, string> = {}
    try {
      headers = JSON.parse(headersStr)
    } catch {
      headers = { 'Content-Type': 'application/json' }
    }

    const fetchOptions: RequestInit = {
      method,
      headers,
    }
    if (body && method !== 'GET') {
      fetchOptions.body = body
    }

    try {
      const resp = await fetch(url, fetchOptions)
      const text = await resp.text()
      if (!resp.ok) {
        return `HTTP ${resp.status}: ${text.slice(0, 500)}`
      }
      // 如果是 HTML，提取文本
      if (text.includes('<html') || text.includes('<!DOCTYPE')) {
        const stripped = text
          .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
          .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s{2,}/g, '\n')
          .trim()
        return stripped.slice(0, 3000)
      }
      return text.slice(0, 4000)
    } catch (e: any) {
      throw new Error(`请求失败: ${e.message}`)
    }
  },
}
