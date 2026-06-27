// ════════════════════════════════════════════════════════════
// services/plugins/types.ts — Plugin 系统类型定义
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code plugins/bundled/：每个 plugin 是一个独立模块
// 可注入：命令、工具、system prompt、hook
// ════════════════════════════════════════════════════════════

export interface PluginManifest {
  /** 唯一 ID */
  id: string;
  /** 显示名 */
  name: string;
  /** 版本 */
  version: string;
  /** 描述 */
  description: string;
  /** 作者 */
  author?: string;
  /** 主入口（相对 plugin 目录的 .ts/.js 路径） */
  main: string;
  /** 依赖的其他 plugin ID */
  dependencies?: string[];
  /** 是否启用 */
  enabled: boolean;
  /** 加载来源：bundled | local | npm */
  source: 'bundled' | 'local' | 'npm';
  /** 安装路径 */
  path: string;
}

export interface PluginContext {
  /** 日志输出（写到 stderr，不污染 ink） */
  log: (msg: string) => void;
  /** 当前工作目录 */
  cwd: string;
  /** 配置文件路径 */
  configDir: string;
  /** 注册命令 */
  registerCommand: (cmd: PluginCommand) => void;
  /** 注册工具 */
  registerTool: (tool: PluginTool) => void;
  /** 注入系统提示 */
  injectSystemPrompt: (prompt: string) => void;
  /** 注册 hook */
  onHook: (event: PluginHookEvent, handler: PluginHookHandler) => void;
}

export interface PluginCommand {
  name: string;
  description: string;
  aliases?: string[];
  handler: (args: string[]) => Promise<void> | void;
}

export interface PluginTool {
  name: string;
  description: string;
  /** JSON schema for input */
  inputSchema: object;
  /** 执行函数 */
  execute: (input: any) => Promise<{ success: boolean; output: string; error?: string }>;
}

export type PluginHookEvent =
  | 'beforeMessage'    // 用户消息发送前
  | 'afterMessage'     // AI 回复后
  | 'beforeToolUse'    // 工具调用前
  | 'afterToolUse'     // 工具调用后
  | 'onSessionStart'   // 会话开始
  | 'onSessionEnd';    // 会话结束

export type PluginHookHandler = (ctx: PluginHookContext) => Promise<void> | void;

export interface PluginHookContext {
  event: PluginHookEvent;
  data: any;
}

/** Plugin 模块的导出接口 */
export interface PluginModule {
  /** 初始化函数 */
  setup?: (ctx: PluginContext) => Promise<void> | void;
  /** 卸载函数 */
  teardown?: () => Promise<void> | void;
}

/** 加载状态 */
export type PluginStatus = 'unloaded' | 'loading' | 'loaded' | 'error';

export interface PluginInstance {
  manifest: PluginManifest;
  module: PluginModule | null;
  status: PluginStatus;
  error: string | null;
  commands: PluginCommand[];
  tools: PluginTool[];
  systemPrompts: string[];
  hooks: Map<PluginHookEvent, PluginHookHandler[]>;
}
