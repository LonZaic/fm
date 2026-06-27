// ════════════════════════════════════════════════════════════
// services/plugins/pluginManager.ts — Plugin 加载/管理
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code plugins/bundled/：
//   - 从 ~/.forgemeteor/plugins/ 加载本地 plugin
//   - 从内置 bundled/ 加载（core 提供的默认 plugin）
//   - 动态 import + setup()，提供 PluginContext 注入能力
//
// 加载顺序：bundled → local（按 manifest.dependencies 拓扑排序）
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync } from 'fs';
import { readdir, readFile, stat } from 'fs/promises';
import { join, extname } from 'path';
import { homedir } from 'os';
import type {
  PluginManifest,
  PluginContext,
  PluginCommand,
  PluginTool,
  PluginModule,
  PluginInstance,
  PluginHookEvent,
  PluginHookHandler,
} from './types.ts';

const PLUGINS_DIR = join(homedir(), '.forgemeteor', 'plugins');
const BUNDLED_DIR = join(process.cwd(), 'src', 'services', 'plugins', 'bundled');

// ─── 全局注册表 ───────────────────────────────────────────
const instances = new Map<string, PluginInstance>();
const globalCommands = new Map<string, PluginCommand & { pluginId: string }>();
const globalTools = new Map<string, PluginTool & { pluginId: string }>();
const globalSystemPrompts: Array<{ pluginId: string; prompt: string }> = [];
const globalHooks = new Map<PluginHookEvent, Array<{ pluginId: string; handler: PluginHookHandler }>>();

/** 确保插件目录存在 */
export function ensurePluginsDir(): void {
  if (!existsSync(PLUGINS_DIR)) {
    mkdirSync(PLUGINS_DIR, { recursive: true });
  }
}

/** 扫描某个目录下的所有 plugin manifest */
async function scanPluginManifests(dir: string, source: PluginManifest['source']): Promise<PluginManifest[]> {
  if (!existsSync(dir)) return [];
  const manifests: PluginManifest[] = [];

  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }

  for (const entry of entries) {
    const entryPath = join(dir, entry);
    let s;
    try {
      s = await stat(entryPath);
    } catch {
      continue;
    }
    if (!s.isDirectory()) continue;

    // 读 plugin.json
    const manifestPath = join(entryPath, 'plugin.json');
    if (!existsSync(manifestPath)) continue;
    try {
      const raw = await readFile(manifestPath, 'utf-8');
      const m = JSON.parse(raw) as Partial<PluginManifest>;
      manifests.push({
        id: m.id ?? entry,
        name: m.name ?? entry,
        version: m.version ?? '0.0.0',
        description: m.description ?? '',
        author: m.author,
        main: m.main ?? 'index.ts',
        dependencies: m.dependencies ?? [],
        enabled: m.enabled ?? true,
        source,
        path: entryPath,
      });
    } catch {
      // 跳过损坏的 manifest
    }
  }

  return manifests;
}

/** 创建 PluginContext（注入给 plugin setup） */
function createPluginContext(pluginId: string): PluginContext {
  return {
    log: (msg) => process.stderr.write(`[plugin:${pluginId}] ${msg}\n`),
    cwd: process.cwd(),
    configDir: PLUGINS_DIR,
    registerCommand: (cmd) => {
      globalCommands.set(cmd.name, { ...cmd, pluginId });
    },
    registerTool: (tool) => {
      globalTools.set(tool.name, { ...tool, pluginId });
    },
    injectSystemPrompt: (prompt) => {
      globalSystemPrompts.push({ pluginId, prompt });
    },
    onHook: (event, handler) => {
      if (!globalHooks.has(event)) globalHooks.set(event, []);
      globalHooks.get(event)!.push({ pluginId, handler });
    },
  };
}

/** 动态加载 plugin 模块 */
async function loadModule(manifest: PluginManifest): Promise<PluginModule | null> {
  const mainPath = join(manifest.path, manifest.main);
  if (!existsSync(mainPath)) return null;

  try {
    // 动态 import（支持 .ts 通过 bun/node loader）
    const mod = await import(`file://${mainPath.replace(/\\/g, '/')}`);
    return mod as PluginModule;
  } catch (e) {
    throw new Error(`加载 ${manifest.id} 失败: ${e}`);
  }
}

/** 加载单个 plugin */
export async function loadPlugin(manifest: PluginManifest): Promise<PluginInstance> {
  // 已加载
  if (instances.has(manifest.id) && instances.get(manifest.id)!.status === 'loaded') {
    return instances.get(manifest.id)!;
  }

  const instance: PluginInstance = {
    manifest,
    module: null,
    status: 'loading',
    error: null,
    commands: [],
    tools: [],
    systemPrompts: [],
    hooks: new Map(),
  };
  instances.set(manifest.id, instance);

  if (!manifest.enabled) {
    instance.status = 'unloaded';
    return instance;
  }

  try {
    // 检查依赖
    for (const dep of manifest.dependencies ?? []) {
      const depInst = instances.get(dep);
      if (!depInst || depInst.status !== 'loaded') {
        throw new Error(`依赖 ${dep} 未加载`);
      }
    }

    const module = await loadModule(manifest);
    instance.module = module;

    if (module?.setup) {
      const ctx = createPluginContext(manifest.id);
      await module.setup(ctx);
    }

    instance.status = 'loaded';
  } catch (e: any) {
    instance.status = 'error';
    instance.error = e?.message || String(e);
  }

  return instance;
}

/** 卸载 plugin */
export async function unloadPlugin(pluginId: string): Promise<void> {
  const inst = instances.get(pluginId);
  if (!inst) return;
  try {
    await inst.module?.teardown?.();
  } catch {}
  // 清理全局注册
  for (const [name, cmd] of globalCommands) {
    if (cmd.pluginId === pluginId) globalCommands.delete(name);
  }
  for (const [name, tool] of globalTools) {
    if (tool.pluginId === pluginId) globalTools.delete(name);
  }
  for (let i = globalSystemPrompts.length - 1; i >= 0; i--) {
    if (globalSystemPrompts[i]!.pluginId === pluginId) {
      globalSystemPrompts.splice(i, 1);
    }
  }
  for (const [event, handlers] of globalHooks) {
    globalHooks.set(event, handlers.filter((h) => h.pluginId !== pluginId));
  }
  inst.status = 'unloaded';
}

/** 加载所有 plugin（bundled + local） */
export async function loadAllPlugins(): Promise<void> {
  ensurePluginsDir();
  const [bundled, local] = await Promise.all([
    scanPluginManifests(BUNDLED_DIR, 'bundled'),
    scanPluginManifests(PLUGINS_DIR, 'local'),
  ]);

  // bundled 优先
  for (const m of bundled) {
    await loadPlugin(m);
  }
  // 然后 local
  for (const m of local) {
    await loadPlugin(m);
  }
}

/** 触发 hook */
export async function triggerHook(event: PluginHookEvent, data: any): Promise<void> {
  const handlers = globalHooks.get(event);
  if (!handlers) return;
  for (const { handler, pluginId } of handlers) {
    try {
      await handler({ event, data });
    } catch (e) {
      process.stderr.write(`[plugin:${pluginId}] hook ${event} 失败: ${e}\n`);
    }
  }
}

// ─── 查询 ─────────────────────────────────────────────────

/** 获取所有 plugin 实例 */
export function listPlugins(): PluginInstance[] {
  return Array.from(instances.values());
}

/** 获取所有已注册命令 */
export function getPluginCommands(): Array<PluginCommand & { pluginId: string }> {
  return Array.from(globalCommands.values());
}

/** 获取所有已注册工具 */
export function getPluginTools(): Array<PluginTool & { pluginId: string }> {
  return Array.from(globalTools.values());
}

/** 获取所有注入的系统提示 */
export function getPluginSystemPrompts(): string[] {
  return globalSystemPrompts.map((s) => s.prompt);
}

/** 启用/禁用 plugin */
export async function setPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
  const inst = instances.get(pluginId);
  if (!inst) return;
  inst.manifest.enabled = enabled;
  if (enabled && inst.status !== 'loaded') {
    await loadPlugin(inst.manifest);
  } else if (!enabled && inst.status === 'loaded') {
    await unloadPlugin(pluginId);
  }
}
