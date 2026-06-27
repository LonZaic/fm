// ============================================================
// 工具注册表 — 所有工具的"花名册"
// ============================================================
// 这是 ForgeMeteor 的"工具箱"。
// AI 收到的 tool_defs 就是从这里读取的。
//
// 每个工具是一个 ToolDef 对象，包含:
//   name        → AI 用什么名字调用（如 "file_read"）
//   description → 告诉 AI 这个工具是干什么的（越详细 AI 用得越好）
//   parameters  → 参数 JSON Schema（AI 根据这个传参）
//   handler     → 执行函数（后端真正运行的东西）
//   requiresPermission → 是否需要用户授权（如 bash 和 file_write 需要）
//
// 所有工具通过 registerTool() 注册到 tools Map 中。
// getAllToolDefs() 返回所有工具 → 转成 API 格式 → 发送给 LLM。
// ============================================================
import type { ToolDef } from '../types.js'
import { bashTool } from './bash.js'           // 终端命令执行
import { fileReadTool, fileWriteTool } from './file.js'  // 文件读写
import { editTool } from './edit.js'            // 精确字符串替换（replace_in_file）
import { globTool } from './glob.js'           // 文件发现（glob pattern）
import { searchTool } from './search.js'       // 代码搜索（ripgrep）
import { webTool } from './web.js'             // 网页抓取/HTTP请求
import { webSearchTool } from './web_search.js' // 网络搜索
import { pptTool, wordTool } from './office.js' // Office 文档生成
import { videoMergeTool, imageTool } from './media.js' // 媒体处理
import { spawnAgentTool, setAgentEventEmitter, setCurrentSessionId } from './spawn_agent.js' // 子Agent并行
import { btwLookupTool } from './btw_lookup.js' // BTW 查资料（主 agent 自动调用）
import { weatherTool } from './weather.js'   // 天气查询（免 Key）
import { timeTool } from './time.js'         // 时区/时间工具
import { githubTool } from './github.js'     // GitHub API 操作
import { gitTool } from './git.js'           // Git 版本控制操作
import { codeAnalyzeTool } from './code_analyze.js'  // 代码分析工具
import { pdfConvertTool } from './pdf.js'   // 转 PDF 工具
import { allWaitTools } from './wait/index.js'    // 等待/休眠/定时/监控工具
import { allAgentTools } from './agent/index.js'  // Agent 内置工具集
import { allLspTools } from './lsp.js'  // LSP 工具（诊断/定义/hover）
import { enableToolsTool } from './enable_tools.js'  // 工具组惰性加载开关

// ─── 工具注册表 ────────────────────────────────────────────

/** 所有已注册的工具 — key=工具名, value=ToolDef */
const tools: Map<string, ToolDef> = new Map()

/** 注册一个工具 — 加入 Map */
export function registerTool(tool: ToolDef): void {
  tools.set(tool.name, tool)
}

/** 获取所有工具定义 — 用于构建 API 请求中的 tools 参数 */
export function getAllToolDefs(): ToolDef[] {
  return Array.from(tools.values())
}

/** 按名称获取单个工具 */
export function getTool(name: string): ToolDef | undefined {
  return tools.get(name)
}

// 导出子Agent事件发射器设置函数
export { setAgentEventEmitter, setCurrentSessionId } from './spawn_agent.js'

// ════════════════════════════════════════════════
// 注册所有内置工具
// ════════════════════════════════════════════════

// 1. bash — 终端命令
//    AI 调用它来运行 npm install / git commit / python main.py 等
//    requiresPermission: true → 执行前弹窗让用户确认
registerTool(bashTool)

// 2. file_read — 读取文件
//    AI 调用它来读取代码文件。比 bash cat/head/tail 更安全
//    不需要权限（读文件是安全的）
registerTool(fileReadTool)

// 3. file_write — 写入/覆盖文件
//    AI 调用它来创建新文件或完全重写
//    requiresPermission: true → 写文件前弹窗确认
registerTool(fileWriteTool)

// 3. replace_in_file — 精确字符串替换（局部修改）
//    AI 调用它来做局部代码修改，不用重写整个文件
//    比 sed/awk 更安全、精确
registerTool(editTool)

// 4. glob — 文件发现
//    AI 用 glob pattern 搜索文件（如 "src/**/*.ts"）
//    比 bash ls/find 更快更结构化
registerTool(globTool)

// 5. search — 代码搜索（ripgrep）
//    AI 用它搜索代码内容，支持正则
//    比 bash grep/rg 更安全
registerTool(searchTool)

// 6. web — 网络请求/网页抓取
registerTool(webTool)

// 7. web_search — 网络搜索
registerTool(webSearchTool)

// 8. ppt_create — 生成 PPT 演示文稿
registerTool(pptTool)

// 9. word_create — 生成 Word 文档
registerTool(wordTool)

// 10. video_merge — 视频合并
registerTool(videoMergeTool)

// 11. image_process — 图片处理
registerTool(imageTool)

// 12. spawn_agent — 派生子Agent并行工作
//     最重要的工具之一：让 AI 同时读多个文件/搜索多个方向
registerTool(spawnAgentTool)

// 13. btw_lookup — BTW 查资料（主 agent 自动调用）
//     遇到不确定的事实时，派子 agent 查，不污染主上下文
registerTool(btwLookupTool)

// 14. weather — 天气查询（免 API Key，open-meteo）
registerTool(weatherTool)

// 15. time — 时区/时间工具
registerTool(timeTool)

// 16. github — GitHub API 操作
registerTool(githubTool)

// 17. git — Git 版本控制操作（提交/分支/diff/log/status 等）
//     让 AI 能直接管理版本控制，不用通过 bash 绕路
//     危险操作（push --force / reset --hard）禁止执行
registerTool(gitTool)

// 18. code_analyze — 代码分析工具
//     分析项目结构、依赖关系、代码复杂度、符号提取
//     帮助 AI 快速理解陌生代码库
registerTool(codeAnalyzeTool)

// 19. pdf_convert — 转 PDF 工具
//     支持 markdown/html/text → PDF（纯 Node.js 实现，无外部依赖）
registerTool(pdfConvertTool)

// 20. enable_tools — 工具组惰性加载开关（核心工具，always-on）
//     AI 按需启用其他工具组，省 token
registerTool(enableToolsTool)

// 20-29. 等待/休眠/定时/监控工具集
//   wait_for_duration / wait_for_command / wait_for_file / schedule_wakeup
//   cron_create / cron_delete / cron_list
//   monitor_start / monitor_stop / monitor_list
//   让 AI 能在等待时"睡觉"，不浪费 token，用户可继续交互
for (const tool of allWaitTools) {
  registerTool(tool)
}

// 30-45. Agent 内置工具集
//   notebook_edit / powershell / workflow / skill_call
//   plan_mode_enter / plan_mode_exit
//   worktree_enter / worktree_exit
//   task_create / task_update / task_get / task_list / task_stop / task_output
//   push_notification / ask_user
for (const tool of allAgentTools) {
  registerTool(tool)
}

// 46-48. LSP 工具集
//   lsp_diagnostics / lsp_definition / lsp_hover
//   静态分析能力：诊断、跳转定义、hover 类型/文档
//   优雅降级：LSP 不可用时返回提示，不报错
for (const tool of allLspTools) {
  registerTool(tool)
}

// ════════════════════════════════════════════════
// MCP 扩展工具 — 动态加载 src/mcp/extensions/
// ════════════════════════════════════════════════

import { loadMCPExtensions, registerDynamicTool, unregisterDynamicTool, listDynamicTools, getMcpCatalog, installMcpTool, uninstallMcpTool, isMcpInstalled } from '../mcp/registry.js'

/** 初始化 MCP 扩展工具（在 server 启动时调用） */
export async function initMCPTools(): Promise<number> {
  const extensions = await loadMCPExtensions()
  for (const tool of extensions) {
    if (!tools.has(tool.name)) {
      registerTool(tool)
    }
  }
  return extensions.length
}

// ═══ 运行时动态工具管理 ═══

/** 运行时注册一个工具（MCP-like dynamic registration） */
export function registerRuntimeTool(tool: ToolDef): boolean {
  if (tools.has(tool.name)) return false  // 同名工具已存在
  const ok = registerDynamicTool(tool)
  if (ok) registerTool(tool)
  return ok
}

/** 运行时移除一个工具 */
export function unregisterRuntimeTool(name: string): boolean {
  if (!tools.has(name)) return false
  tools.delete(name)
  return unregisterDynamicTool(name)
}

/** MCP 工具目录 + 安装/卸载 */
export { listDynamicTools, getMcpCatalog, installMcpTool, uninstallMcpTool, isMcpInstalled }
