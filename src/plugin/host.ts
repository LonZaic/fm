// ════════════════════════════════════════════════════════════
// plugin/host.ts — Plugin Host（生命周期 + 注册表 + 事件总线）
// ════════════════════════════════════════════════════════════
// 借鉴 opencode packages/core/src/plugin.ts + plugin/host.ts
//
// 核心能力：
//   1. 生命周期：load / unload / reload / wait
//   2. 并发锁：同一 ID 不能并发加载（KeyedMutex 思路）
//   3. Scope 管理：每个插件用独立 AbortController，卸载时 abort
//   4. 状态机：unloaded → loading → loaded / error → unloading → unloaded
//   5. 失败重试：load 失败后状态置 error，可重新 load
//   6. 事件总线：plugin.added / plugin.removed / plugin.failed
//   7. 全局注册表：commands / tools / systemPrompts / hooks / slots
//   8. 与现有 fm-cli 集成：把 plugin tool 注册到 toolRegistry，command 注册到 commands
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import type {
  Plugin,
  PluginContext,
  PluginModule,
  PluginManifest,
  PluginInstance,
  PluginHost as IPluginHost,
  PluginCommand,
  PluginEvent,
  Hooks,
  AnyToolDefinition,
  TuiSlotRegistration,
  TuiSlotRenderer,
  AuthHook,
  ProviderHook,
  PluginOptions,
} from './types.ts';
import {
  discoverAllPlugins,
  loadPluginModule,
  createEmptyInstance,
  getPluginDataDir,
  installNpmPlugin,
  ensurePluginsDirs,
  type DiscoveredPlugins,
} from './loader.ts';
import { registerRuntimeTool, unregisterRuntimeTool } from '../core/tools/index.ts';
import { commands as builtinCommands, findCommand as findBuiltinCommand } from '../commands/index.ts';
import { list as listProviders, getActive as getActiveProvider } from '../core/provider/index.ts';
import type { ToolDef, ToolParameters } from '../core/types.ts';
import { z } from 'zod';

const FM_DIR = join(homedir(), '.forgemeteor');
const PLUGINS_DIR = join(FM_DIR, 'plugins');
const PLUGIN_STATE_FILE = join(PLUGINS_DIR, 'state.json');

// ─── zod schema → JSON Schema 转换 ──────────────────────────

/** 把 zod schema 转 JSON Schema（用于发给 LLM）*/
function zodToJsonSchema(schema: z.ZodObject<z.ZodRawShape>): ToolParameters {
  // zod v4: 用 .shape 获取字段映射（v3 的 _def.shape() 已废弃）
  const shape = (schema as any).shape ?? (schema as any)._def?.shape?.() ?? {};
  const properties: Record<string, any> = {};
  const required: string[] = [];

  for (const [key, field] of Object.entries(shape)) {
    const def = (field as any)._def;
    const isOptional = def.typeName === 'ZodOptional';
    const actualField = isOptional ? def.innerType : field;
    const actualDef = (actualField as any)._def;

    let type = 'string';
    let description: string | undefined = (actualField as any).description;
    let enumValues: unknown[] | undefined;

    switch (actualDef.typeName) {
      case 'ZodString':
        type = 'string';
        break;
      case 'ZodNumber':
        type = 'number';
        break;
      case 'ZodBoolean':
        type = 'boolean';
        break;
      case 'ZodArray':
        type = 'array';
        break;
      case 'ZodEnum':
        type = 'string';
        enumValues = actualDef.values;
        break;
      case 'ZodObject':
        type = 'object';
        break;
    }

    const prop: any = { type, description };
    if (enumValues) prop.enum = enumValues;
    properties[key] = prop;

    if (!isOptional) required.push(key);
  }

  return {
    type: 'object',
    properties,
    required: required.length > 0 ? required : undefined,
  };
}

/** 把 plugin ToolDefinition 转成 ToolDef（注册到 toolRegistry）*/
function toolDefFromPlugin(name: string, def: AnyToolDefinition, pluginId: string): ToolDef {
  return {
    name,
    description: `[plugin:${pluginId}] ${def.description}`,
    parameters: zodToJsonSchema(z.object(def.args)),
    requiresPermission: def.requiresPermission,
    handler: async (args) => {
      const ctx = {
        sessionID: (globalThis as any).__fmCurrentSessionId ?? 'unknown',
        messageID: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        directory: process.cwd(),
        abort: new AbortController().signal,
        metadata: () => {},
        ask: async () => {},
      };
      const result = await def.execute(args as any, ctx);
      if (typeof result === 'string') return result;
      return result.output;
    },
  };
}

// ─── 全局注册表 ─────────────────────────────────────────────

interface GlobalRegistries {
  instances: Map<string, PluginInstance>;
  commands: Map<string, PluginCommand & { pluginId: string }>;
  tools: Map<string, { name: string; def: AnyToolDefinition; pluginId: string }>;
  systemPrompts: Array<{ pluginId: string; prompt: string; id: string }>;
  hooks: Map<keyof Hooks, Array<{ pluginId: string; handler: any }>>;
  slots: Map<string, TuiSlotRegistration & { pluginId: string }>;
  eventHandlers: Set<(event: PluginEvent) => void | Promise<void>>;
  abortControllers: Map<string, AbortController>;
  /** 加载锁：同一 ID 同时只能有一个 load/unload */
  loadingLocks: Map<string, Promise<void>>;
  /** 加载等待者：其他线程调 wait() 时挂起 */
  waiters: Map<string, Array<{ resolve: () => void; reject: (e: any) => void }>>;
}

function createRegistries(): GlobalRegistries {
  return {
    instances: new Map(),
    commands: new Map(),
    tools: new Map(),
    systemPrompts: [],
    hooks: new Map(),
    slots: new Map(),
    eventHandlers: new Set(),
    abortControllers: new Map(),
    loadingLocks: new Map(),
    waiters: new Map(),
  };
}

// ─── 状态持久化 ─────────────────────────────────────────────

interface PluginState {
  enabled: Record<string, boolean>;
  options: Record<string, PluginOptions>;
}

function loadState(): PluginState {
  try {
    if (existsSync(PLUGIN_STATE_FILE)) {
      return JSON.parse(readFileSync(PLUGIN_STATE_FILE, 'utf-8'));
    }
  } catch {}
  return { enabled: {}, options: {} };
}

function saveState(state: PluginState): void {
  try {
    writeFileSync(PLUGIN_STATE_FILE, JSON.stringify(state, null, 2));
  } catch {}
}

// ─── Plugin Context 工厂 ────────────────────────────────────

function createPluginContext(
  pluginId: string,
  registries: GlobalRegistries,
  abortController: AbortController,
  host: IPluginHost,
): PluginContext {
  const dataDir = getPluginDataDir(pluginId);
  const kvFile = join(dataDir, 'kv.json');
  const log = (msg: string) => process.stderr.write(`[plugin:${pluginId}] ${msg}\n`);
  const warn = (msg: string) => process.stderr.write(`[plugin:${pluginId}] WARN: ${msg}\n`);
  const error = (msg: string) => process.stderr.write(`[plugin:${pluginId}] ERROR: ${msg}\n`);

  // 简易 KV 存储
  const loadKv = (): Record<string, unknown> => {
    try {
      if (existsSync(kvFile)) return JSON.parse(readFileSync(kvFile, 'utf-8'));
    } catch {}
    return {};
  };
  const saveKv = (data: Record<string, unknown>) => {
    try { writeFileSync(kvFile, JSON.stringify(data, null, 2)); } catch {}
  };
  let kvData = loadKv();

  return {
    id: pluginId,
    log, warn, error,
    cwd: process.cwd(),
    configDir: FM_DIR,
    dataDir,
    signal: abortController.signal,

    registerCommand: (cmd) => {
      const fullCmd = { ...cmd, pluginId };
      registries.commands.set(cmd.name, fullCmd);
      log(`注册命令: /${cmd.name}`);
      return () => {
        if (registries.commands.get(cmd.name)?.pluginId === pluginId) {
          registries.commands.delete(cmd.name);
        }
      };
    },

    registerTool: (name, def) => {
      registries.tools.set(name, { name, def, pluginId });
      const toolDef = toolDefFromPlugin(name, def, pluginId);
      const ok = registerRuntimeTool(toolDef);
      if (ok) log(`注册工具: ${name}`);
      else warn(`工具 ${name} 注册失败（同名已存在）`);
      return () => {
        if (registries.tools.get(name)?.pluginId === pluginId) {
          registries.tools.delete(name);
          unregisterRuntimeTool(name);
        }
      };
    },

    injectSystemPrompt: (prompt) => {
      const id = `${pluginId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      registries.systemPrompts.push({ pluginId, prompt, id });
      return () => {
        const idx = registries.systemPrompts.findIndex((s) => s.id === id);
        if (idx >= 0) registries.systemPrompts.splice(idx, 1);
      };
    },

    onHook: (event, handler) => {
      if (!registries.hooks.has(event)) registries.hooks.set(event, []);
      const entry = { pluginId, handler };
      registries.hooks.get(event)!.push(entry);
      return () => {
        const arr = registries.hooks.get(event);
        if (!arr) return;
        const idx = arr.indexOf(entry);
        if (idx >= 0) arr.splice(idx, 1);
      };
    },

    onEvent: (handler) => {
      registries.eventHandlers.add(handler);
      return () => registries.eventHandlers.delete(handler);
    },

    registerSlot: (slot, render, options) => {
      const regId = `${pluginId}:${slot}:${Date.now()}`;
      const registration: TuiSlotRegistration & { pluginId: string } = {
        pluginId,
        slot,
        render: render as TuiSlotRenderer,
        priority: options?.priority ?? 0,
        mode: options?.mode ?? 'append',
        enabled: true,
      };
      registries.slots.set(regId, registration);
      log(`注册插槽: ${slot}`);
      return () => {
        registries.slots.delete(regId);
      };
    },

    registerRoute: (_routes) => {
      // TODO: TUI 路由系统（暂不接入，预留接口）
      log(`注册路由（暂未实现）`);
      return () => {};
    },

    kv: {
      get: <T = unknown>(key: string, fallback?: T): T => {
        return (kvData[key] as T) ?? (fallback as T);
      },
      set: (key: string, value: unknown) => {
        kvData[key] = value;
        saveKv(kvData);
      },
      delete: (key: string) => {
        delete kvData[key];
        saveKv(kvData);
      },
    },

    services: {
      listProviders: async () => listProviders(),
      getActiveProvider: async () => getActiveProvider(),
      executeCommand: async (name, args) => {
        // 先查 plugin 命令
        const pluginCmd = registries.commands.get(name);
        if (pluginCmd) {
          // 命令执行需要 CommandContext，这里只能简单触发
          log(`executeCommand: /${name} ${args.join(' ')}`);
          return;
        }
        // 再查内置命令
        const builtin = findBuiltinCommand(name);
        if (builtin) {
          log(`executeCommand (builtin): /${name}`);
          return;
        }
        warn(`命令不存在: /${name}`);
      },
    },
  };
}

// ─── Plugin Host 实现 ───────────────────────────────────────

export class PluginHostImpl implements IPluginHost {
  private registries: GlobalRegistries = createRegistries();
  private state: PluginState = loadState();
  private discovered: DiscoveredPlugins | null = null;

  /** 加载所有插件（按拓扑顺序）*/
  async loadAll(): Promise<void> {
    ensurePluginsDirs();
    this.discovered = await discoverAllPlugins();

    if (this.discovered.cycles.length > 0) {
      process.stderr.write(`[plugin] 检测到循环依赖: ${JSON.stringify(this.discovered.cycles)}\n`);
    }

    for (const manifest of this.discovered.sorted) {
      // 应用持久化的 enabled 状态
      if (manifest.id in this.state.enabled) {
        manifest.enabled = this.state.enabled[manifest.id]!;
      }
      if (manifest.id in this.state.options) {
        manifest.options = { ...manifest.options, ...this.state.options[manifest.id] };
      }

      if (!manifest.enabled) {
        const inst = createEmptyInstance(manifest);
        this.registries.instances.set(manifest.id, inst);
        continue;
      }

      try {
        await this.load(manifest.id);
      } catch (e: any) {
        process.stderr.write(`[plugin:${manifest.id}] 加载失败: ${e?.message || e}\n`);
      }
    }
  }

  /** 加载单个插件 */
  async load(id: string): Promise<PluginInstance> {
    // 并发锁
    const existing = this.registries.instances.get(id);
    if (existing?.status === 'loaded') return existing;
    if (existing?.status === 'loading') {
      // 等待正在进行的加载
      await this.wait(id);
      return this.registries.instances.get(id) ?? existing;
    }

    // 找 manifest
    if (!this.discovered) {
      this.discovered = await discoverAllPlugins();
    }
    const manifest = this.discovered.sorted.find((m) => m.id === id);
    if (!manifest) throw new Error(`插件不存在: ${id}`);

    const inst = createEmptyInstance(manifest);
    inst.status = 'loading';
    this.registries.instances.set(id, inst);

    try {
      // 加载模块
      const module = await loadPluginModule(manifest);
      inst.module = module;

      // 创建 AbortController（卸载时 abort）
      const abortController = new AbortController();
      this.registries.abortControllers.set(id, abortController);

      // 决定用 server 还是 tui 入口（默认 server）
      const pluginFn: Plugin | undefined = module.server ?? module.tui;
      if (!pluginFn) throw new Error('插件未导出 server/tui/default');

      const ctx = createPluginContext(id, this.registries, abortController, this);
      const options = manifest.options;

      // 调用插件工厂
      const hooks = await pluginFn(ctx, options);
      inst.hooks = hooks;
      inst.dispose = async () => {
        try {
          await hooks.dispose?.();
        } catch (e: any) {
          process.stderr.write(`[plugin:${id}] dispose 失败: ${e?.message || e}\n`);
        }
        abortController.abort();
      };

      inst.status = 'loaded';
      inst.loadedAt = Date.now();

      // 注册 hooks 到全局注册表（声明式：Hooks.tool / Hooks.auth / Hooks.provider）
      if (hooks.tool) {
        for (const [name, def] of Object.entries(hooks.tool)) {
          this.registries.tools.set(name, { name, def, pluginId: id });
          const toolDef = toolDefFromPlugin(name, def, id);
          registerRuntimeTool(toolDef);
        }
      }

      // 触发事件
      await this.emitEvent({ type: 'plugin.added', id });

      // 通知等待者
      const waiters = this.registries.waiters.get(id);
      if (waiters) {
        for (const w of waiters) w.resolve();
        this.registries.waiters.delete(id);
      }

      return inst;
    } catch (e: any) {
      inst.status = 'error';
      inst.error = e?.message || String(e);
      process.stderr.write(`[plugin:${id}] 加载失败: ${inst.error}\n${e?.stack ?? ''}\n`);

      // 通知等待者失败
      const waiters = this.registries.waiters.get(id);
      if (waiters) {
        for (const w of waiters) w.reject(e);
        this.registries.waiters.delete(id);
      }

      await this.emitEvent({ type: 'plugin.failed', id, error: inst.error ?? '未知错误' });
      throw e;
    }
  }

  /** 卸载单个插件 */
  async unload(id: string): Promise<void> {
    const inst = this.registries.instances.get(id);
    if (!inst) return;
    if (inst.status === 'unloaded' || inst.status === 'unloading') return;

    inst.status = 'unloading';

    // 调用 dispose
    try {
      if (inst.dispose) await inst.dispose();
    } catch (e: any) {
      process.stderr.write(`[plugin:${id}] dispose 错误: ${e?.message || e}\n`);
    }

    // 清理全局注册
    for (const [name, cmd] of this.registries.commands) {
      if (cmd.pluginId === id) this.registries.commands.delete(name);
    }
    for (const [name, tool] of this.registries.tools) {
      if (tool.pluginId === id) {
        this.registries.tools.delete(name);
        unregisterRuntimeTool(name);
      }
    }
    for (let i = this.registries.systemPrompts.length - 1; i >= 0; i--) {
      if (this.registries.systemPrompts[i]!.pluginId === id) {
        this.registries.systemPrompts.splice(i, 1);
      }
    }
    for (const [event, handlers] of this.registries.hooks) {
      this.registries.hooks.set(event, handlers.filter((h) => h.pluginId !== id));
    }
    for (const [regId, reg] of this.registries.slots) {
      if (reg.pluginId === id) this.registries.slots.delete(regId);
    }

    this.registries.abortControllers.delete(id);

    inst.status = 'unloaded';
    inst.loadedAt = null;
    inst.dispose = null;

    await this.emitEvent({ type: 'plugin.removed', id });
  }

  /** 重新加载 */
  async reload(id: string): Promise<PluginInstance> {
    // 重新扫描，获取最新 manifest（支持热重载）
    this.discovered = await discoverAllPlugins();
    await this.unload(id);
    // 清除旧实例
    this.registries.instances.delete(id);
    return this.load(id);
  }

  /** 等待插件加载完成 */
  async wait(id: string): Promise<void> {
    const inst = this.registries.instances.get(id);
    if (!inst) throw new Error(`插件不存在: ${id}`);
    if (inst.status === 'loaded') return;
    if (inst.status === 'error') throw new Error(`插件 ${id} 加载失败: ${inst.error}`);

    // 正在 loading，挂起等待
    return new Promise((resolve, reject) => {
      if (!this.registries.waiters.has(id)) {
        this.registries.waiters.set(id, []);
      }
      this.registries.waiters.get(id)!.push({ resolve, reject });
    });
  }

  /** 启用/禁用 */
  async setEnabled(id: string, enabled: boolean): Promise<void> {
    this.state.enabled[id] = enabled;
    saveState(this.state);

    const inst = this.registries.instances.get(id);
    if (!inst) return;

    if (enabled && inst.status !== 'loaded') {
      await this.load(id);
    } else if (!enabled && inst.status === 'loaded') {
      await this.unload(id);
    }
  }

  list(): PluginInstance[] {
    return Array.from(this.registries.instances.values());
  }

  get(id: string): PluginInstance | undefined {
    return this.registries.instances.get(id);
  }

  /** 触发 hook（按注册顺序调用所有 handler）*/
  async triggerHook<K extends keyof Hooks>(
    event: K,
    input: any,
    output: any,
  ): Promise<void> {
    const handlers = this.registries.hooks.get(event);
    if (!handlers || handlers.length === 0) return;

    for (const { handler, pluginId } of handlers) {
      try {
        await handler(input, output);
      } catch (e: any) {
        process.stderr.write(`[plugin:${pluginId}] hook ${String(event)} 失败: ${e?.message || e}\n`);
      }
    }
  }

  /** 触发事件 */
  async emitEvent(event: PluginEvent): Promise<void> {
    for (const handler of this.registries.eventHandlers) {
      try {
        await handler(event);
      } catch (e: any) {
        process.stderr.write(`[plugin] event handler 失败: ${e?.message || e}\n`);
      }
    }
  }

  onEvent(handler: (event: PluginEvent) => void | Promise<void>): () => void {
    this.registries.eventHandlers.add(handler);
    return () => this.registries.eventHandlers.delete(handler);
  }

  getCommands(): Array<PluginCommand & { pluginId: string }> {
    return Array.from(this.registries.commands.values());
  }

  getTools(): Array<{ name: string; def: AnyToolDefinition; pluginId: string }> {
    return Array.from(this.registries.tools.values());
  }

  getSystemPrompts(): string[] {
    return this.registries.systemPrompts.map((s) => s.prompt);
  }

  getSlotRegistrations(): Array<TuiSlotRegistration & { pluginId: string }> {
    return Array.from(this.registries.slots.values());
  }

  async install(spec: string, options: { global?: boolean } = {}): Promise<{ ok: boolean; dir?: string; message?: string }> {
    const result = await installNpmPlugin(spec, options);
    if (result.ok) {
      // 安装成功后重新扫描
      this.discovered = await discoverAllPlugins();
    }
    return result;
  }

  /** 设置插件选项（运行时）*/
  setOptions(id: string, options: PluginOptions): void {
    this.state.options[id] = { ...this.state.options[id], ...options };
    saveState(this.state);
    const inst = this.registries.instances.get(id);
    if (inst) inst.manifest.options = { ...inst.manifest.options, ...options };
  }
}

// ─── 单例 ───────────────────────────────────────────────────

let _host: PluginHostImpl | null = null;

/** 获取 Plugin Host 单例 */
export function getPluginHost(): PluginHostImpl {
  if (!_host) {
    _host = new PluginHostImpl();
  }
  return _host;
}

/** 重置 host（测试用）*/
export function _resetPluginHostForTest(): void {
  _host = null;
}

// ─── 桥接到现有 commands 系统 ───────────────────────────────

/**
 * 查找命令时同时搜索 plugin 命令
 * 在 commands/index.ts 的 findCommand 中调用
 */
export function findPluginCommand(name: string): PluginCommand | undefined {
  if (!_host) return undefined;
  return _host.getCommands().find((c) => c.name === name || c.aliases?.includes(name));
}

/**
 * 获取所有 plugin 命令名（用于 /help）
 */
export function listPluginCommandNames(): Array<{ name: string; desc: string; aliases?: string[]; pluginId: string }> {
  if (!_host) return [];
  return _host.getCommands().map((c) => ({
    name: c.name,
    desc: c.description,
    aliases: c.aliases,
    pluginId: c.pluginId,
  }));
}

/**
 * 获取所有 plugin 注入的系统提示（agentService 调用）
 */
export function getPluginSystemPrompts(): string[] {
  if (!_host) return [];
  return _host.getSystemPrompts();
}
