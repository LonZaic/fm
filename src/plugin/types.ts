// ════════════════════════════════════════════════════════════
// plugin/types.ts — FM CLI Plugin 系统类型定义（v2）
// ════════════════════════════════════════════════════════════
// 借鉴 opencode packages/plugin/src/index.ts + packages/plugin/src/tool.ts
// 设计原则：
//   1. 插件 = 异步工厂函数，返回 Hooks（声明式注册各类扩展点）
//   2. 工具用 zod 定义参数 schema（与 opencode tool() 一致）
//   3. TUI 插槽分 host slot（系统提供）+ custom slot（插件自定义）
//   4. 完整生命周期：dispose/event/auth/provider/chat hooks/permission/tool hooks
//   5. 与现有 services/plugins/ 系统并存，新插件用 v2，旧插件继续工作
//
// 插件形态：
//   - Server plugin：跑在主进程，注册 tool/command/provider/hook
//   - TUI plugin：跑在 ink 渲染层，注册 slot/route/keybind
//   - 一个插件可同时是 server + tui（参考 opencode PluginModule/TuiPluginModule）
// ════════════════════════════════════════════════════════════
import type { z } from 'zod';
import type { ReactElement } from 'react';
import type { ToolDef } from '../core/types.ts';
import type { CommandDef } from '../commands/index.ts';
import type { Provider } from '../core/provider/types.ts';

// ─── 工具定义（借鉴 opencode tool()）────────────────────────

export type ToolContext = {
  /** 当前会话 ID */
  sessionID: string;
  /** 当前消息 ID */
  messageID: string;
  /** 当前 agent 名 */
  agent?: string;
  /** 当前项目目录（优先于 process.cwd()）*/
  directory: string;
  /** 项目 worktree 根（用于相对路径）*/
  worktree?: string;
  /** 中断信号 */
  abort: AbortSignal;
  /** 设置工具元数据（标题/附加信息）*/
  metadata?(input: { title?: string; metadata?: Record<string, unknown> }): void;
  /** 请求权限（危险操作前调用）*/
  ask?(input: AskInput): Promise<void>;
};

export type AskInput = {
  permission: string;
  patterns: string[];
  always: string[];
  metadata: Record<string, unknown>;
};

export type ToolAttachment = {
  type: 'file';
  mime: string;
  url: string;
  filename?: string;
};

export type ToolResult =
  | string
  | {
      title?: string;
      output: string;
      metadata?: Record<string, unknown>;
      attachments?: ToolAttachment[];
    };

/**
 * 工具定义工厂（借鉴 opencode tool()）
 * 用 zod schema 描述参数，自动转 JSON Schema 发给 LLM
 */
export interface ToolDefinition<Args extends z.ZodRawShape = z.ZodRawShape> {
  description: string;
  args: Args;
  execute(args: z.infer<z.ZodObject<Args>>, context: ToolContext): Promise<ToolResult>;
  /** 是否需要权限（默认 false）*/
  requiresPermission?: boolean;
}

/** 工具定义的简短类型（不带泛型参数）*/
export type AnyToolDefinition = ToolDefinition<z.ZodRawShape>;

/** tool() 工厂函数（与 opencode 一致的 API）*/
export function tool<Args extends z.ZodRawShape>(input: ToolDefinition<Args>): ToolDefinition<Args> {
  return input;
}
tool.schema = {} as typeof z;

// ─── Provider Hook（借鉴 opencode ProviderHook）──────────────

export type ProviderHookContext = {
  auth?: Record<string, unknown>;
};

export type ProviderHook = {
  id: string;
  /** 动态返回该 provider 的模型列表（覆盖默认）*/
  models?(provider: Provider, ctx: ProviderHookContext): Promise<Record<string, unknown>>;
};

// ─── Auth Hook（借鉴 opencode AuthHook）──────────────────────

export type AuthMethod =
  | {
      type: 'api';
      label: string;
      prompts?: AuthPrompt[];
      authorize?(inputs?: Record<string, string>): Promise<
        | { type: 'success'; key: string; metadata?: Record<string, string> }
        | { type: 'failed' }
      >;
    }
  | {
      type: 'oauth';
      label: string;
      prompts?: AuthPrompt[];
      authorize(inputs?: Record<string, string>): Promise<AuthOAuthResult>;
    };

export type AuthPrompt =
  | {
      type: 'text';
      key: string;
      message: string;
      placeholder?: string;
      validate?: (value: string) => string | undefined;
      when?: AuthRule;
    }
  | {
      type: 'select';
      key: string;
      message: string;
      options: Array<{ label: string; value: string; hint?: string }>;
      when?: AuthRule;
    };

export type AuthRule = {
  key: string;
  op: 'eq' | 'neq';
  value: string;
};

export type AuthOAuthResult = { url: string; instructions: string } & (
  | {
      method: 'auto';
      callback(): Promise<AuthOAuthCallbackResult>;
    }
  | {
      method: 'code';
      callback(code: string): Promise<AuthOAuthCallbackResult>;
    }
);

export type AuthOAuthCallbackResult =
  | ({ type: 'success'; provider?: string } & (
      | { refresh: string; access: string; expires: number; accountId?: string }
      | { key: string; metadata?: Record<string, string> }
    ))
  | { type: 'failed' };

export type AuthHook = {
  provider: string;
  methods: AuthMethod[];
};

// ─── Plugin Command（slash 命令注册）─────────────────────────

export type PluginCommand = CommandDef & {
  /** 来源插件 ID（自动注入）*/
  pluginId?: string;
  /** 分类（用于 /help 分组）*/
  category?: string;
  /** 是否隐藏（不在 /help 显示）*/
  hidden?: boolean;
};

// ─── TUI 插槽系统（借鉴 opencode TuiSlotMap）────────────────

/** 插槽渲染模式 */
export type SlotMode = 'replace' | 'stack' | 'append';

/** 系统提供的 host 插槽（与 opencode TuiHostSlotMap 对齐）*/
export interface TuiHostSlotMap {
  /** App 顶部（在 StatusRow 之上）*/
  app_top: {};
  /** App 底部（在所有内容之下）*/
  app_bottom: {};
  /** 状态栏右侧（StatusRow 内）*/
  status_bar_right: {};
  /** Footer 区域（FooterBar 同位置，可替换 TIP）*/
  footer: {};
  /** 输入框左侧装饰 */
  prompt_left: {};
  /** 输入框右侧装饰 */
  prompt_right: {};
  /** Sidebar 标题 */
  sidebar_title: { sessionId?: string; title?: string };
  /** Sidebar 内容 */
  sidebar_content: { sessionId?: string };
  /** Sidebar 底部 */
  sidebar_footer: { sessionId?: string };
  /** 卡片流之前 */
  before_cards: {};
  /** 卡片流之后 */
  after_cards: {};
}

/** 自定义插槽（插件可定义自己的插槽让其他插件用）*/
export type TuiCustomSlotMap = Record<string, object>;

export type TuiSlotMap<Custom extends TuiCustomSlotMap = {}> = TuiHostSlotMap & Custom;

export type TuiSlotProps<Name extends string> = {
  name: Name;
  mode?: SlotMode;
  children?: ReactElement | ReactElement[] | null;
} & (Name extends keyof TuiHostSlotMap ? TuiHostSlotMap[Name] : Record<string, unknown>);

/** 插件注册的插槽渲染函数 */
export type TuiSlotRenderer<Props extends object = {}> = (props: Props) => ReactElement | null;

export type TuiSlotRegistration<Props extends object = {}> = {
  /** 插件 ID（自动注入）*/
  pluginId?: string;
  /** 插槽名 */
  slot: string;
  /** 优先级（数字越大越靠前，默认 0）*/
  priority?: number;
  /** 渲染模式（默认 append）*/
  mode?: SlotMode;
  /** 渲染函数 */
  render: TuiSlotRenderer<Props>;
  /** 是否启用 */
  enabled?: boolean;
};

// ─── TUI 路由（借鉴 opencode TuiRouteDefinition）────────────

export type TuiRouteDefinition = {
  name: string;
  render: (input: { params?: Record<string, unknown> }) => ReactElement;
};

// ─── 事件（借鉴 opencode Event）──────────────────────────────

export type PluginEvent =
  | { type: 'plugin.added'; id: string }
  | { type: 'plugin.removed'; id: string }
  | { type: 'plugin.failed'; id: string; error: string }
  | { type: 'session.start'; sessionId: string }
  | { type: 'session.end'; sessionId: string }
  | { type: 'message.before'; sessionId: string; message: string }
  | { type: 'message.after'; sessionId: string; assistantMessage?: string }
  | { type: 'tool.before'; sessionId: string; tool: string; callId: string; args: unknown }
  | { type: 'tool.after'; sessionId: string; tool: string; callId: string; result: unknown }
  | { type: 'permission.ask'; sessionId: string; tool: string; patterns: string[] }
  | { type: 'config.changed'; config: unknown };

// ─── Plugin Context（host 注入给插件）────────────────────────

export interface PluginContext {
  /** 插件 ID */
  id: string;
  /** 日志输出（写到 stderr，不污染 ink）*/
  log: (msg: string) => void;
  /** 警告日志 */
  warn: (msg: string) => void;
  /** 错误日志 */
  error: (msg: string) => void;
  /** 当前工作目录 */
  cwd: string;
  /** FM CLI 配置目录（~/.forgemeteor/）*/
  configDir: string;
  /** 插件数据目录（~/.forgemeteor/plugins/data/<id>/）*/
  dataDir: string;
  /** 中断信号（卸载时 abort）*/
  signal: AbortSignal;
  /** 注册命令 */
  registerCommand: (cmd: PluginCommand) => () => void;
  /** 注册工具 */
  registerTool: (name: string, def: AnyToolDefinition) => () => void;
  /** 注入系统提示 */
  injectSystemPrompt: (prompt: string) => () => void;
  /** 注册 hook */
  onHook: <K extends keyof Hooks>(event: K, handler: NonNullable<Hooks[K]>) => () => void;
  /** 订阅事件 */
  onEvent: (handler: (event: PluginEvent) => void | Promise<void>) => () => void;
  /** 注册 TUI 插槽 */
  registerSlot: <Props extends object = {}>(
    slot: string,
    render: TuiSlotRenderer<Props>,
    options?: { priority?: number; mode?: SlotMode },
  ) => () => void;
  /** 注册 TUI 路由 */
  registerRoute: (routes: TuiRouteDefinition[]) => () => void;
  /** KV 存储（插件私有）*/
  kv: {
    get<T = unknown>(key: string, fallback?: T): T;
    set(key: string, value: unknown): void;
    delete(key: string): void;
  };
  /** 访问 FM CLI 内部服务（高级）*/
  services: {
    /** Provider 列表 */
    listProviders(): Promise<Provider[]>;
    /** 当前活跃 provider */
    getActiveProvider(): Promise<Provider | null>;
    /** 触发命令 */
    executeCommand(name: string, args: string[]): Promise<void>;
  };
}

// ─── Hooks（借鉴 opencode Hooks 接口）────────────────────────

export interface Hooks {
  /** 卸载时清理资源 */
  dispose?: () => Promise<void> | void;
  /** 事件订阅 */
  event?: (input: { event: PluginEvent }) => Promise<void> | void;
  /** 配置变更 */
  config?: (input: unknown) => Promise<void> | void;
  /** 注册工具（声明式）*/
  tool?: Record<string, AnyToolDefinition>;
  /** Auth 钩子 */
  auth?: AuthHook;
  /** Provider 钩子 */
  provider?: ProviderHook;
  /** 用户消息接收时 */
  'chat.message'?: (
    input: { sessionID: string; agent?: string; model?: { providerID: string; modelID: string }; messageID?: string },
    output: { message: string },
  ) => Promise<void> | void;
  /** 修改 LLM 参数 */
  'chat.params'?: (
    input: { sessionID: string; agent: string; message: string },
    output: { temperature?: number; topP?: number; maxOutputTokens?: number; options?: Record<string, unknown> },
  ) => Promise<void> | void;
  /** 修改 HTTP headers */
  'chat.headers'?: (
    input: { sessionID: string; agent: string; message: string },
    output: { headers: Record<string, string> },
  ) => Promise<void> | void;
  /** 权限询问 */
  'permission.ask'?: (
    input: { sessionId: string; tool: string; patterns: string[] },
    output: { status: 'ask' | 'deny' | 'allow' },
  ) => Promise<void> | void;
  /** 命令执行前 */
  'command.execute.before'?: (
    input: { command: string; sessionId: string; args: string },
    output: { parts: unknown[] },
  ) => Promise<void> | void;
  /** 工具执行前 */
  'tool.execute.before'?: (
    input: { tool: string; sessionId: string; callId: string },
    output: { args: unknown },
  ) => Promise<void> | void;
  /** 工具执行后 */
  'tool.execute.after'?: (
    input: { tool: string; sessionId: string; callId: string; args: unknown },
    output: { title?: string; output?: string; metadata?: unknown },
  ) => Promise<void> | void;
  /** Shell env 注入 */
  'shell.env'?: (
    input: { cwd: string; sessionId?: string; callId?: string },
    output: { env: Record<string, string> },
  ) => Promise<void> | void;
  /** 工具定义修改（运行时改 description/parameters）*/
  'tool.definition'?: (
    input: { toolId: string },
    output: { description?: string; parameters?: unknown },
  ) => Promise<void> | void;
  /** 系统提示变换 */
  'system.transform'?: (
    input: { sessionId?: string },
    output: { system: string[] },
  ) => Promise<void> | void;
}

// ─── Plugin 主接口 ────────────────────────────────────────────

/**
 * 插件主接口（借鉴 opencode Plugin）
 * 异步工厂函数：接收 PluginContext，返回 Hooks
 */
export type Plugin = (ctx: PluginContext, options?: PluginOptions) => Promise<Hooks>;

/** 插件选项（来自 package.json fm-plugin 配置）*/
export type PluginOptions = Record<string, unknown>;

/** 插件模块（与 opencode PluginModule 对齐）*/
export interface PluginModule {
  /** 显式指定 ID（默认用 package.json name）*/
  id?: string;
  /** Server 端插件 */
  server?: Plugin;
  /** TUI 端插件（如有则同时注入到 ink 渲染层）*/
  tui?: Plugin;
}

// ─── 插件元信息 ────────────────────────────────────────────────

export type PluginSource = 'bundled' | 'local' | 'npm' | 'project';

export interface PluginManifest {
  /** 唯一 ID（与 PluginModule.id 一致）*/
  id: string;
  /** 显示名 */
  name: string;
  /** 版本 */
  version: string;
  /** 描述 */
  description: string;
  /** 作者 */
  author?: string;
  /** 主入口（相对路径）*/
  main: string;
  /** 依赖的其他 plugin ID */
  dependencies?: string[];
  /** 是否启用 */
  enabled: boolean;
  /** 加载来源 */
  source: PluginSource;
  /** 安装路径 */
  path: string;
  /** 是否 TUI 插件（有 tui 入口）*/
  tui?: boolean;
  /** 配置选项（用户在 config 里设的）*/
  options?: PluginOptions;
  /** 文件指纹（用于热重载检测，host 内部使用）*/
  fingerprint?: string;
}

export type PluginStatus = 'unloaded' | 'loading' | 'loaded' | 'error' | 'unloading';

export interface PluginInstance {
  manifest: PluginManifest;
  module: PluginModule | null;
  hooks: Hooks | null;
  status: PluginStatus;
  error: string | null;
  /** 加载时间戳 */
  loadedAt: number | null;
  /** 卸载函数 */
  dispose: (() => Promise<void>) | null;
  /** 文件指纹（用于热重载检测）*/
  fingerprint?: string;
}

// ─── Plugin Host 接口（对外暴露的 API）─────────────────────

export interface PluginHost {
  /** 加载所有插件 */
  loadAll(): Promise<void>;
  /** 加载单个插件 */
  load(id: string): Promise<PluginInstance>;
  /** 卸载单个插件 */
  unload(id: string): Promise<void>;
  /** 重新加载（先 unload 再 load）*/
  reload(id: string): Promise<PluginInstance>;
  /** 等待插件加载完成（如果正在加载）*/
  wait(id: string): Promise<void>;
  /** 启用/禁用 */
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** 列出所有插件 */
  list(): PluginInstance[];
  /** 获取单个插件 */
  get(id: string): PluginInstance | undefined;
  /** 触发 hook */
  triggerHook<K extends keyof Hooks>(
    event: K,
    input: any,
    output: any,
  ): Promise<void>;
  /** 触发事件 */
  emitEvent(event: PluginEvent): Promise<void>;
  /** 订阅事件 */
  onEvent(handler: (event: PluginEvent) => void | Promise<void>): () => void;
  /** 获取所有已注册命令 */
  getCommands(): Array<PluginCommand & { pluginId: string }>;
  /** 获取所有已注册工具 */
  getTools(): Array<{ name: string; def: AnyToolDefinition; pluginId: string }>;
  /** 获取所有注入的系统提示 */
  getSystemPrompts(): string[];
  /** 获取所有 TUI 插槽注册 */
  getSlotRegistrations(): Array<TuiSlotRegistration & { pluginId: string }>;
  /** 安装新插件（从 npm 或本地路径）*/
  install(spec: string, options?: { global?: boolean }): Promise<{ ok: boolean; dir?: string; message?: string }>;
}
