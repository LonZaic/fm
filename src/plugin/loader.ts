// ════════════════════════════════════════════════════════════
// plugin/loader.ts — Plugin 多源加载器
// ════════════════════════════════════════════════════════════
// 借鉴 opencode packages/core/src/plugin.ts + 各 plugin 加载入口
//
// 加载来源（4 个）：
//   1. bundled    — src/plugin/bundled/* 内置插件（与 fm-cli 同仓库）
//   2. local      — ~/.forgemeteor/plugins/<dir>/ 用户本地插件
//   3. project    — 当前项目 package.json 的 fm-plugin 字段（项目级插件）
//   4. npm        — 全局/局部 npm 包（包名以 fm-plugin- 开头或 package.json 有 fm-plugin 字段）
//
// 加载顺序：bundled → project → local → npm（依赖在前）
// 拓扑排序：根据 manifest.dependencies 解析加载顺序
//
// 文件指纹：mtime + size 用于热重载判断
// 错误隔离：单个插件加载失败不影响其他插件
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync } from 'fs';
import { readdir, readFile, stat } from 'fs/promises';
import { join, extname, resolve, dirname } from 'path';
import { homedir } from 'os';
import { createHash } from 'crypto';
import type {
  PluginManifest,
  PluginModule,
  PluginSource,
  PluginInstance,
} from './types.ts';

const FM_DIR = join(homedir(), '.forgemeteor');
const PLUGINS_DIR = join(FM_DIR, 'plugins');
const BUNDLED_DIR = resolve(process.cwd(), 'src', 'plugin', 'bundled');
const PLUGINS_DATA_DIR = join(PLUGINS_DIR, 'data');

/** 确保插件目录存在 */
export function ensurePluginsDirs(): void {
  if (!existsSync(PLUGINS_DIR)) mkdirSync(PLUGINS_DIR, { recursive: true });
  if (!existsSync(PLUGINS_DATA_DIR)) mkdirSync(PLUGINS_DATA_DIR, { recursive: true });
}

/** 获取插件数据目录（每个插件一个独立目录）*/
export function getPluginDataDir(pluginId: string): string {
  const dir = join(PLUGINS_DATA_DIR, pluginId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** 获取本地插件目录 */
export function getLocalPluginsDir(): string {
  return PLUGINS_DIR;
}

/** 获取内置插件目录 */
export function getBundledPluginsDir(): string {
  return BUNDLED_DIR;
}

// ─── 文件指纹（用于热重载）──────────────────────────────────

export async function fileFingerprint(filePath: string): Promise<string> {
  try {
    const s = await stat(filePath);
    return createHash('sha1').update(`${filePath}:${s.size}:${s.mtimeMs}`).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

async function dirFingerprint(dirPath: string): Promise<string> {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const files: string[] = [];
    for (const e of entries) {
      if (e.isFile() && /\.(ts|js|tsx|jsx|json)$/.test(e.name)) {
        files.push(join(dirPath, e.name));
      }
    }
    const fingerprints = await Promise.all(files.map(fileFingerprint));
    return createHash('sha1').update(fingerprints.join('|')).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

// ─── Manifest 解析 ──────────────────────────────────────────

/** 从 plugin.json 读取 manifest */
async function readPluginJsonManifest(
  dir: string,
  source: PluginSource,
): Promise<PluginManifest | null> {
  const manifestPath = join(dir, 'plugin.json');
  if (!existsSync(manifestPath)) return null;
  try {
    const raw = await readFile(manifestPath, 'utf-8');
    const m = JSON.parse(raw) as Partial<PluginManifest>;
    const entry = await dirFingerprint(dir);
    return {
      id: m.id ?? dirname(dir),
      name: m.name ?? m.id ?? dirname(dir),
      version: m.version ?? '0.0.0',
      description: m.description ?? '',
      author: m.author,
      main: m.main ?? 'index.ts',
      dependencies: m.dependencies ?? [],
      enabled: m.enabled ?? true,
      source,
      path: dir,
      tui: m.tui,
      options: m.options,
      fingerprint: entry,
    };
  } catch {
    return null;
  }
}

/** 从 package.json 读取 manifest（识别 fm-plugin 字段）*/
async function readPackageJsonManifest(
  dir: string,
  source: PluginSource,
): Promise<PluginManifest | null> {
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    const raw = await readFile(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw) as {
      name?: string;
      version?: string;
      description?: string;
      author?: string;
      main?: string;
      dependencies?: Record<string, string>;
      fmPlugin?: {
        id?: string;
        enabled?: boolean;
        tui?: boolean;
        dependencies?: string[];
        options?: Record<string, unknown>;
      };
    };
    // 必须有 fm-plugin 字段或 name 以 fm-plugin- 开头才算 FM 插件
    const isFmPlugin = !!pkg.fmPlugin || (pkg.name?.startsWith('fm-plugin-') ?? false);
    if (!isFmPlugin) return null;

    const fp = await dirFingerprint(dir);
    return {
      id: pkg.fmPlugin?.id ?? pkg.name ?? dirname(dir),
      name: pkg.name ?? pkg.fmPlugin?.id ?? dirname(dir),
      version: pkg.version ?? '0.0.0',
      description: pkg.description ?? '',
      author: pkg.author,
      main: pkg.main ?? 'index.ts',
      dependencies: pkg.fmPlugin?.dependencies ?? [],
      enabled: pkg.fmPlugin?.enabled ?? true,
      source,
      path: dir,
      tui: pkg.fmPlugin?.tui,
      options: pkg.fmPlugin?.options,
      fingerprint: fp,
    };
  } catch {
    return null;
  }
}

/** 扫描一个目录下的所有 plugin manifest */
async function scanPluginManifests(
  dir: string,
  source: PluginSource,
): Promise<PluginManifest[]> {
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

    // 优先读 plugin.json，其次 package.json
    const manifest =
      (await readPluginJsonManifest(entryPath, source)) ||
      (await readPackageJsonManifest(entryPath, source));
    if (manifest) manifests.push(manifest);
  }

  return manifests;
}

/** 扫描项目级插件（cwd/package.json 的 fm-plugin 字段，main 指向项目内文件）*/
async function scanProjectPlugin(cwd: string): Promise<PluginManifest[]> {
  const pkgPath = join(cwd, 'package.json');
  if (!existsSync(pkgPath)) return [];
  try {
    const raw = await readFile(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw) as {
      name?: string;
      version?: string;
      fmPlugin?: {
        enabled?: boolean;
        main?: string;
        tui?: boolean;
        dependencies?: string[];
        options?: Record<string, unknown>;
      };
    };
    if (!pkg.fmPlugin?.main) return [];
    const mainPath = resolve(cwd, pkg.fmPlugin.main);
    const fp = await fileFingerprint(mainPath);
    return [{
      id: `project:${pkg.name ?? 'local'}`,
      name: pkg.name ?? 'Project Plugin',
      version: pkg.version ?? '0.0.0',
      description: 'Project-level plugin from package.json fm-plugin field',
      main: pkg.fmPlugin.main,
      dependencies: pkg.fmPlugin.dependencies ?? [],
      enabled: pkg.fmPlugin.enabled ?? true,
      source: 'project' as const,
      path: cwd,
      tui: pkg.fmPlugin.tui,
      options: pkg.fmPlugin.options,
      fingerprint: fp,
    }];
  } catch {
    return [];
  }
}

// ─── 收集所有 manifest ──────────────────────────────────────

export interface DiscoveredPlugins {
  bundled: PluginManifest[];
  project: PluginManifest[];
  local: PluginManifest[];
  npm: PluginManifest[];
  /** 所有插件，按加载顺序（拓扑）排好 */
  sorted: PluginManifest[];
  /** 拓扑排序中遇到的循环依赖 */
  cycles: string[][];
}

/** 收集所有来源的 manifest，按依赖拓扑排序 */
export async function discoverAllPlugins(cwd: string = process.cwd()): Promise<DiscoveredPlugins> {
  ensurePluginsDirs();
  const [bundled, project, local] = await Promise.all([
    scanPluginManifests(BUNDLED_DIR, 'bundled'),
    scanProjectPlugin(cwd),
    scanPluginManifests(PLUGINS_DIR, 'local'),
  ]);

  // npm 插件：从 ~/.forgemeteor/plugins/npm/ 扫描（npm install 后落地的位置）
  const npmDir = join(PLUGINS_DIR, 'npm');
  const npm = await scanPluginManifests(npmDir, 'npm');

  const all = [...bundled, ...project, ...local, ...npm];

  // 拓扑排序
  const { sorted, cycles } = topologicalSort(all);

  return { bundled, project, local, npm, sorted, cycles };
}

/** 拓扑排序（Kahn 算法）*/
function topologicalSort(manifests: PluginManifest[]): {
  sorted: PluginManifest[];
  cycles: string[][];
} {
  const byId = new Map(manifests.map((m) => [m.id, m]));
  const inDegree = new Map<string, number>();
  const graph = new Map<string, string[]>();  // id → 依赖它的 ids

  for (const m of manifests) {
    inDegree.set(m.id, 0);
    graph.set(m.id, []);
  }
  for (const m of manifests) {
    for (const dep of m.dependencies ?? []) {
      if (byId.has(dep)) {
        graph.get(dep)!.push(m.id);
        inDegree.set(m.id, (inDegree.get(m.id) ?? 0) + 1);
      }
    }
  }

  const sorted: PluginManifest[] = [];
  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }
  while (queue.length > 0) {
    const id = queue.shift()!;
    const m = byId.get(id);
    if (m) sorted.push(m);
    for (const next of graph.get(id) ?? []) {
      const newDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, newDeg);
      if (newDeg === 0) queue.push(next);
    }
  }

  // 检测循环
  const cycles: string[][] = [];
  for (const [id, deg] of inDegree) {
    if (deg > 0) {
      cycles.push([id]);  // 简化：只列出有环的节点
    }
  }

  return { sorted, cycles };
}

// ─── 动态加载模块 ───────────────────────────────────────────

/**
 * 动态加载插件模块
 * 支持 .ts（bun/node loader）/ .js / .tsx
 * 跨平台路径处理：Windows 反斜杠 → 正斜杠
 */
export async function loadPluginModule(manifest: PluginManifest): Promise<PluginModule> {
  const mainPath = resolve(manifest.path, manifest.main);
  if (!existsSync(mainPath)) {
    throw new Error(`主入口不存在: ${mainPath}`);
  }

  // file:// URL，跨平台兼容
  const fileUrl = `file://${mainPath.replace(/\\/g, '/')}`;

  let mod: any;
  try {
    mod = await import(fileUrl);
  } catch (e: any) {
    throw new Error(`import 失败: ${e?.message || e}\n${e?.stack ?? ''}`);
  }

  // 模块形态：
  //   1. export default plugin（函数）
  //   2. export const server = plugin
  //   3. export const tui = plugin
  //   4. export const id = 'xxx'
  const result: PluginModule = {};

  if (mod.default && typeof mod.default === 'function') {
    // 默认导出当作 server 插件
    result.server = mod.default;
  }
  if (typeof mod.server === 'function') {
    result.server = mod.server;
  }
  if (typeof mod.tui === 'function') {
    result.tui = mod.tui;
  }
  if (typeof mod.id === 'string') {
    result.id = mod.id;
  }

  if (!result.server && !result.tui) {
    throw new Error(`插件 ${manifest.id} 没有导出 server/tui/default 函数`);
  }

  return result;
}

// ─── 安装插件（npm）──────────────────────────────────────────

/**
 * 安装 npm 插件到 ~/.forgemeteor/plugins/npm/<pkg>/
 * 使用 bun add / npm install，根据运行时自动选
 */
export async function installNpmPlugin(
  spec: string,
  options: { global?: boolean } = {},
): Promise<{ ok: boolean; dir?: string; message?: string }> {
  const npmDir = join(PLUGINS_DIR, 'npm');
  if (!existsSync(npmDir)) mkdirSync(npmDir, { recursive: true });

  // 简单包名校验
  if (!/^[\w@\-./]+$/.test(spec)) {
    return { ok: false, message: `非法包名: ${spec}` };
  }

  // 在 npm 目录下创建临时 package.json 并安装
  const pkgDir = join(npmDir, spec.replace(/^@/, '').replace(/[\/@]/g, '-'));
  if (!existsSync(pkgDir)) mkdirSync(pkgDir, { recursive: true });

  const pkgJsonPath = join(pkgDir, 'package.json');
  if (!existsSync(pkgJsonPath)) {
    await import('fs/promises').then((fs) =>
      fs.writeFile(pkgJsonPath, JSON.stringify({
        name: `fm-plugin-host-${Date.now()}`,
        version: '0.0.0',
        private: true,
      }, null, 2))
    );
  }

  // 优先用 bun，回退 npm
  const { execSync } = await import('child_process');
  const cmd = process.versions.bun
    ? `bun add ${spec}`
    : `npm install ${spec}`;

  try {
    execSync(cmd, { cwd: pkgDir, stdio: 'pipe' });
  } catch (e: any) {
    return { ok: false, message: `安装失败: ${e?.message || e}` };
  }

  // 安装后定位到包的实际目录
  let pkgMainDir = pkgDir;
  try {
    const pkgJson = JSON.parse(await readFile(join(pkgDir, 'node_modules', spec, 'package.json'), 'utf-8'));
    pkgMainDir = join(pkgDir, 'node_modules', spec);
    const isFmPlugin = !!pkgJson.fmPlugin || (pkgJson.name?.startsWith('fm-plugin-') ?? false);
    if (!isFmPlugin) {
      return { ok: false, message: `${spec} 不是 FM CLI 插件（缺少 fm-plugin 字段或 fm-plugin- 前缀）` };
    }
  } catch (e: any) {
    return { ok: false, message: `校验失败: ${e?.message || e}` };
  }

  return { ok: true, dir: pkgMainDir };
}

// ─── 创建空实例 ──────────────────────────────────────────────

export function createEmptyInstance(manifest: PluginManifest): PluginInstance {
  return {
    manifest,
    module: null,
    hooks: null,
    status: 'unloaded',
    error: null,
    loadedAt: null,
    dispose: null,
    fingerprint: manifest.fingerprint,
  };
}
