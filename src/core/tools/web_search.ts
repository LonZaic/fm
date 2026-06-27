// ============================================================
// 网络搜索工具 — 使用 Bing 搜索
// ============================================================
import type { ToolDef } from '../types.js'

export const webSearchTool: ToolDef = {
  name: 'web_search',
  description: `在网络上搜索信息（使用 Bing）。用于查找最新资讯、技术资料、API文档、错误解决方案等。

## 适用场景
- 查技术问题：\`"FastAPI CORS 配置 2024"\`
- 查最新文档：\`"Vue 3.4 新特性"\`
- 查错误信息：\`"TypeError: Cannot read properties of undefined 解决方法"\`
- 查库/框架版本：\`"React 19 升级指南"\`

## 使用策略
- 关键词要具体：加版本号、年份、关键词过滤
- 不确定时先搜中文，没有好结果再搜英文
- 搜索结果给出后，用 web 工具抓取最相关的页面深入阅读
- 不要用 web_search 替代读项目代码 — 项目自身代码比搜索引擎准确`,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '搜索关键词（支持中英文）' },
    },
    required: ['query'],
  },
  handler: async (args) => {
    const query = encodeURIComponent(args.query as string)
    const results: { title: string; url: string; snippet: string }[] = []

    try {
      const resp = await fetch(
        `https://cn.bing.com/search?q=${query}&setlang=zh-cn&mkt=zh-CN`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'zh-CN,zh;q=0.9',
          },
        },
      )
      const html = await resp.text()

      // 方法1: 解析 b_algo 块中的链接
      const blockRegex = /<li class="b_algo"[^>]*>([\s\S]*?)<\/li>/gi
      let match

      while ((match = blockRegex.exec(html)) !== null) {
        const block = match[1]
        // 提取主要的 target="_blank" 链接
        const linkMatch = block.match(/<a[^>]*target="_blank"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
        if (!linkMatch) continue

        const url = linkMatch[1]
        const title = linkMatch[2]?.replace(/<[^>]+>/g, '').trim() || ''
        // 跳过微软/Bing 的内部链接
        if (url.includes('go.microsoft.com') || url.includes('bing.com') ||
            url.includes('microsoft.com/bing')) continue

        // 提取摘要
        let snippet = ''
        const pMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
        if (pMatch) {
          snippet = pMatch[1]?.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&ensp;/g, ' ').replace(/&#\d+;/g, '').trim() || ''
        }

        if (title && !results.find(r => r.url === url)) {
          results.push({ title, url, snippet: snippet.slice(0, 250) })
        }
      }

      // 方法2: 如果 b_algo 没匹配到，用更简单的提取
      if (results.length === 0) {
        const linkRegex = /<a[^>]*target="_blank"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
        while ((match = linkRegex.exec(html)) !== null && results.length < 8) {
          const url = match[1]
          const title = match[2]?.replace(/<[^>]+>/g, '').trim() || ''
          if (title && title.length > 3 &&
              !url.includes('go.microsoft.com') &&
              !url.includes('bing.com') &&
              !url.includes('live.com') &&
              !results.find(r => r.url === url)) {
            results.push({ title, url, snippet: '' })
          }
        }
      }

      if (results.length === 0) {
        return '未找到搜索结果，请尝试更换搜索关键词'
      }

      // 格式化输出
      return results.slice(0, 6).map((r, i) =>
        `${i + 1}. ${r.title}\n   ${r.url}` +
        (r.snippet ? `\n   ${r.snippet.slice(0, 200)}` : '')
      ).join('\n\n')
    } catch (e: any) {
      throw new Error(`搜索失败: ${e.message}`)
    }
  },
}
