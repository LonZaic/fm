// ============================================================
// MCP (Model Context Protocol) 扩展工具类型
// ============================================================
// ForgeMeteor 支持通过 MCP 扩展新增工具，无需修改核心代码。
// 扩展是一个符合 ToolDef 接口的模块，放在 src/mcp/extensions/ 目录下，
// 启动时自动加载。
//
// 扩展文件约定:
//   - 默认导出或具名导出 tool: ToolDef
//   - 工具必须是纯函数，可同步或异步
//   - 需要权限的工具设置 requiresPermission: true
// ============================================================

import type { ToolDef } from '../types.js'

export { ToolDef }

/** MCP 扩展模块的导出形式 */
export interface MCPExtensionModule {
  tool?: ToolDef
  default?: ToolDef
  tools?: ToolDef[]
}
