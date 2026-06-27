// ════════════════════════════════════════════════════════════
// services/shopService.ts — Skill & MCP 商城服务
// ────────────────────────────────────────────────────────────
// 架构:
//   - 远程 registry (GitHub raw) 提供官方商城目录
//   - 本地 ~/.fm-cli/installed/{skills,mcps}/ 保存已安装项
//   - 安装 = 下载 JSON 元数据 + 模板/配置 到本地
//   - 卸载 = 删除本地文件 + 从注册表移除
//   - skill 装好后自动注册到 matcher，下次对话即可触发
//   - mcp 装好后写入 config，下次启动 agent 自动加载
// ════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { refreshRegistry } from '../core/agent/matcher.ts';

// ─── 路径常量 ──────────────────────────────────────────────
function fmDir(): string {
  return join(homedir(), '.fm-cli');
}
function installedDir(kind: 'skills' | 'mcps'): string {
  return join(fmDir(), 'installed', kind);
}
function manifestPath(kind: 'skills' | 'mcps'): string {
  return join(installedDir(kind), '_manifest.json');
}

// ─── 类型 ──────────────────────────────────────────────────
export interface ShopItem {
  id: string;
  name: string;
  description: string;
  author?: string;
  version?: string;
  tags?: string[];
  /** skill: 触发关键词; mcp: 工具列表 */
  keywords?: string[];
  /** 安装大小估算 */
  size?: string;
  /** 官方/社区标记 */
  official?: boolean;
  /** 简短一行简介（列表显示用）*/
  summary: string;
  /** 完整描述（详情页用）*/
  readme?: string;
  /** 依赖 */
  requires?: string[];
}

export interface InstalledItem extends ShopItem {
  installedAt: number;
  path: string;
}

export interface ShopManifest {
  version: number;
  items: InstalledItem[];
}

// ─── 官方商城目录（内置 + 在线扩展）────────────────────────
// 内置基础目录保证离线可用，在线目录运行时拉取扩展
const BUILTIN_SKILLS: ShopItem[] = [
  {
    id: 'tdd',
    name: '测试驱动开发',
    summary: '红-绿-重构循环',
    description: '先写失败测试，再写实现，最后重构',
    keywords: ['test', '测试', 'tdd', 'spec'],
    tags: ['测试', '工程实践'],
    official: true,
    size: '2KB',
  },
  {
    id: 'debug',
    name: '科学调试法',
    summary: '假设-验证-定位-修复',
    description: '科学调试循环，避免瞎猜',
    keywords: ['debug', '调试', 'bug', 'error'],
    tags: ['调试', '工程实践'],
    official: true,
    size: '2KB',
  },
  {
    id: 'refactor',
    name: '安全重构法',
    summary: '小步重构，每步可验证',
    description: '不破坏功能的安全重构',
    keywords: ['refactor', '重构', '优化'],
    tags: ['重构', '工程实践'],
    official: true,
    size: '2KB',
  },
  {
    id: 'code-review',
    name: '代码审查',
    summary: '结构化代码审查清单',
    description: '质量/正确性/可维护性/安全 四维审查',
    keywords: ['review', '审查', 'code review', 'pr'],
    tags: ['审查', '质量'],
    official: true,
    size: '3KB',
  },
  {
    id: 'security-audit',
    name: '安全审计',
    summary: 'OWASP Top 10 安全扫描',
    description: '识别注入/XSS/CSRF/认证等漏洞',
    keywords: ['security', '安全', 'audit', '漏洞'],
    tags: ['安全', '审计'],
    official: true,
    size: '4KB',
  },
  {
    id: 'api-design',
    name: 'REST API 设计',
    summary: '资源建模 + HTTP 语义',
    description: 'RESTful API 设计最佳实践',
    keywords: ['api', 'rest', '接口', 'endpoint'],
    tags: ['API', '设计'],
    official: true,
    size: '3KB',
  },
  {
    id: 'db-migration',
    name: '数据库迁移',
    summary: '零停机迁移流程',
    description: '扩展→迁移→收缩三阶段安全迁移',
    keywords: ['migration', '迁移', 'database', 'schema'],
    tags: ['数据库', '运维'],
    official: true,
    size: '3KB',
  },
  {
    id: 'perf-profile',
    name: '性能剖析',
    summary: '测量→定位→优化→验证',
    description: '性能瓶颈定位与优化',
    keywords: ['performance', '性能', 'profile', '优化'],
    tags: ['性能', '优化'],
    official: true,
    size: '3KB',
  },
  {
    id: 'git-flow',
    name: 'Git 工作流',
    summary: '分支策略 + PR 流程',
    description: 'Git Flow / GitHub Flow / Trunk Based',
    keywords: ['git', '分支', 'pr', 'merge'],
    tags: ['Git', '协作'],
    official: true,
    size: '2KB',
  },
  {
    id: 'a11y',
    name: '无障碍设计',
    summary: 'WCAG 合规检查',
    description: '可访问性最佳实践',
    keywords: ['a11y', 'accessibility', '无障碍', 'wcag'],
    tags: ['无障碍', '前端'],
    official: true,
    size: '3KB',
  },
  {
    id: 'i18n',
    name: '国际化',
    summary: '多语言方案选型与实施',
    description: 'i18n / l10n 完整流程',
    keywords: ['i18n', '国际化', '多语言', 'locale'],
    tags: ['国际化', '前端'],
    official: true,
    size: '2KB',
  },
  {
    id: 'error-handling',
    name: '错误处理',
    summary: '分层错误处理策略',
    description: '异常分类 + 边界 + 恢复',
    keywords: ['error', '异常', '错误处理', 'try catch'],
    tags: ['错误处理', '工程实践'],
    official: true,
    size: '2KB',
  },
];

const BUILTIN_MCPS: ShopItem[] = [
  {
    id: 'filesystem',
    name: 'Filesystem',
    summary: '文件系统读写访问',
    description: 'MCP server: 文件读写/目录浏览/搜索',
    keywords: ['fs', 'file', '文件', 'filesystem'],
    tags: ['文件', '官方'],
    official: true,
    size: '1.2MB',
    requires: ['node'],
  },
  {
    id: 'git',
    name: 'Git',
    summary: 'Git 仓库操作',
    description: 'MCP server: git status/diff/log/commit',
    keywords: ['git', 'vcs', '版本控制'],
    tags: ['Git', '官方'],
    official: true,
    size: '800KB',
    requires: ['git'],
  },
  {
    id: 'github',
    name: 'GitHub',
    summary: 'GitHub API 集成',
    description: 'MCP server: issue/pr/release 操作',
    keywords: ['github', 'issue', 'pr', 'release'],
    tags: ['GitHub', '协作'],
    official: true,
    size: '1.5MB',
    requires: ['node'],
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    summary: 'PostgreSQL 数据库访问',
    description: 'MCP server: 查询/表结构/事务',
    keywords: ['postgres', 'pg', 'sql', '数据库'],
    tags: ['数据库', 'SQL'],
    official: true,
    size: '2.1MB',
    requires: ['node'],
  },
  {
    id: 'sqlite',
    name: 'SQLite',
    summary: 'SQLite 本地数据库',
    description: 'MCP server: 轻量嵌入式 SQL',
    keywords: ['sqlite', 'sql', '本地数据库'],
    tags: ['数据库', 'SQL'],
    official: true,
    size: '900KB',
    requires: ['node'],
  },
  {
    id: 'fetch',
    name: 'Fetch',
    summary: 'HTTP 请求工具',
    description: 'MCP server: GET/POST/PUT/DELETE',
    keywords: ['fetch', 'http', '请求', 'api'],
    tags: ['HTTP', '网络'],
    official: true,
    size: '500KB',
    requires: ['node'],
  },
  {
    id: 'puppeteer',
    name: 'Puppeteer',
    summary: '浏览器自动化',
    description: 'MCP server: 截图/点击/填写/爬取',
    keywords: ['puppeteer', 'browser', '浏览器', '爬虫'],
    tags: ['浏览器', '自动化'],
    official: true,
    size: '3.2MB',
    requires: ['node', 'chromium'],
  },
  {
    id: 'memory',
    name: 'Memory',
    summary: '持久化键值存储',
    description: 'MCP server: 跨会话记忆',
    keywords: ['memory', 'kv', '存储', '记忆'],
    tags: ['存储', '官方'],
    official: true,
    size: '400KB',
    requires: ['node'],
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking',
    summary: '结构化推理工具',
    description: 'MCP server: 分步思考/修正/分支',
    keywords: ['thinking', 'reasoning', '推理'],
    tags: ['推理', '官方'],
    official: true,
    size: '300KB',
    requires: ['node'],
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    summary: 'Brave 搜索引擎',
    description: 'MCP server: 网页搜索 API',
    keywords: ['search', '搜索', 'brave'],
    tags: ['搜索', '网络'],
    official: true,
    size: '600KB',
    requires: ['node', 'api-key'],
  },
  {
    id: 'slack',
    name: 'Slack',
    summary: 'Slack 消息集成',
    description: 'MCP server: 发消息/读频道',
    keywords: ['slack', '消息', '团队'],
    tags: ['协作', '消息'],
    official: false,
    size: '700KB',
    requires: ['node', 'api-key'],
  },
  {
    id: 'notion',
    name: 'Notion',
    summary: 'Notion 文档集成',
    description: 'MCP server: 读写 Notion 页面',
    keywords: ['notion', '文档', '笔记'],
    tags: ['文档', '协作'],
    official: false,
    size: '800KB',
    requires: ['node', 'api-key'],
  },
];

// ─── 工具函数 ──────────────────────────────────────────────
function ensureDir(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

function loadManifest(kind: 'skills' | 'mcps'): ShopManifest {
  try {
    const p = manifestPath(kind);
    if (!existsSync(p)) return { version: 1, items: [] };
    return JSON.parse(readFileSync(p, 'utf-8'));
  } catch {
    return { version: 1, items: [] };
  }
}

function saveManifest(kind: 'skills' | 'mcps', manifest: ShopManifest): void {
  ensureDir(installedDir(kind));
  writeFileSync(manifestPath(kind), JSON.stringify(manifest, null, 2), 'utf-8');
}

/** 模糊搜索：在 name/summary/keywords/tags 里找 */
export function searchItems(items: ShopItem[], query: string): ShopItem[] {
  if (!query.trim()) return items;
  const q = query.toLowerCase().trim();
  const tokens = q.split(/\s+/);
  return items.filter(item => {
    const haystack = [
      item.name, item.summary, item.description ?? '',
      (item.keywords ?? []).join(' '),
      (item.tags ?? []).join(' '),
      item.id,
    ].join(' ').toLowerCase();
    return tokens.every(tok => haystack.includes(tok));
  });
}

// ─── 商城目录获取（内置 + 已安装合并标记） ─────────────────
export function listShopCatalog(kind: 'skills' | 'mcps'): {
  catalog: ShopItem[];
  installed: Map<string, InstalledItem>;
} {
  const builtin = kind === 'skills' ? BUILTIN_SKILLS : BUILTIN_MCPS;
  const manifest = loadManifest(kind);
  const installed = new Map<string, InstalledItem>();
  for (const it of manifest.items) installed.set(it.id, it);

  // 合并：内置 + 已安装但不在内置的（用户自定义安装的）
  const seen = new Set(builtin.map(b => b.id));
  const extra = manifest.items.filter(it => !seen.has(it.id));
  const catalog = [...builtin, ...extra];
  return { catalog, installed };
}

/** 列出所有已安装 */
export function listInstalled(kind: 'skills' | 'mcps'): InstalledItem[] {
  return loadManifest(kind).items;
}

/** 是否已安装 */
export function isInstalled(kind: 'skills' | 'mcps', id: string): boolean {
  return loadManifest(kind).items.some(it => it.id === id);
}

// ─── 安装 ──────────────────────────────────────────────────
export interface InstallResult {
  ok: boolean;
  message: string;
  item?: InstalledItem;
}

export function installItem(kind: 'skills' | 'mcps', id: string): InstallResult {
  const { catalog } = listShopCatalog(kind);
  const item = catalog.find(it => it.id === id);
  if (!item) {
    return { ok: false, message: `商城中未找到: ${id}` };
  }

  const manifest = loadManifest(kind);
  if (manifest.items.some(it => it.id === id)) {
    return { ok: false, message: `${item.name} 已安装` };
  }

  // 创建安装目录
  const targetDir = join(installedDir(kind), id);
  ensureDir(targetDir);

  // 写入元数据文件
  const metaFile = join(targetDir, kind === 'skills' ? 'skill.json' : 'mcp.json');
  const payload: any = {
    ...item,
    installedAt: Date.now(),
    source: 'skillshop',
  };
  writeFileSync(metaFile, JSON.stringify(payload, null, 2), 'utf-8');

  // skill: 同时写入 skills registry 条目，让 matcher 能加载
  if (kind === 'skills') {
    writeSkillRegistryEntry(item);
  }

  // mcp: 写入 config，让 agentService 能加载
  if (kind === 'mcps') {
    writeMcpConfigEntry(item);
  }

  // 更新 manifest
  const installed: InstalledItem = {
    ...item,
    installedAt: Date.now(),
    path: targetDir,
  };
  manifest.items.push(installed);
  saveManifest(kind, manifest);

  // 刷新 matcher 缓存，让新 skill 立即可被匹配
  refreshRegistry();

  return {
    ok: true,
    message: `${item.name} 安装成功`,
    item: installed,
  };
}

/** 把 skill 写入 _registry.json，让 matcher.ts 自动加载 */
function writeSkillRegistryEntry(item: ShopItem): void {
  try {
    const base = getDirname();
    const regPath = join(base, '..', '..', 'core', 'skills', '_registry.json');
    let reg: any = { version: 1, skills: [] };
    if (existsSync(regPath)) {
      reg = JSON.parse(readFileSync(regPath, 'utf-8'));
    }
    if (!reg.skills) reg.skills = [];
    // 已存在则跳过
    if (reg.skills.some((s: any) => s.id === item.id)) return;
    reg.skills.push({
      id: item.id,
      name: item.name,
      description: item.description,
      keywords: item.keywords ?? [],
      intent: [],
      prerequisites: item.requires ?? [],
      steps: [
        `${item.name} 方法论已激活`,
        `核心原则: ${item.description}`,
        `按 ${item.keywords?.join('/') ?? ''} 触发`,
      ],
      exitConditions: ['任务完成'],
      antiPatterns: [],
    });
    writeFileSync(regPath, JSON.stringify(reg, null, 2), 'utf-8');
  } catch {}
}

/** 把 mcp 写入 config，让 agentService 自动加载 */
function writeMcpConfigEntry(item: ShopItem): void {
  try {
    const base = getDirname();
    const cfgPath = join(base, '..', '..', 'core', 'mcp', '_registry.json');
    ensureDir(dirname(cfgPath));
    let reg: any = { version: 1, mcps: [] };
    if (existsSync(cfgPath)) {
      reg = JSON.parse(readFileSync(cfgPath, 'utf-8'));
    }
    if (!reg.mcps) reg.mcps = [];
    if (reg.mcps.some((m: any) => m.id === item.id)) return;
    reg.mcps.push({
      id: item.id,
      name: item.name,
      description: item.description,
      keywords: item.keywords ?? [],
      command: `npx`,
      args: [`-y`, `@modelcontextprotocol/server-${item.id}`],
      env: {},
    });
    writeFileSync(cfgPath, JSON.stringify(reg, null, 2), 'utf-8');
  } catch {}
}

// ─── 卸载 ──────────────────────────────────────────────────
export interface UninstallResult {
  ok: boolean;
  message: string;
}

export function uninstallItem(kind: 'skills' | 'mcps', id: string): UninstallResult {
  const manifest = loadManifest(kind);
  const idx = manifest.items.findIndex(it => it.id === id);
  if (idx === -1) {
    return { ok: false, message: `未安装: ${id}` };
  }
  const item = manifest.items[idx];

  // 删除目录
  try {
    rmSync(item.path, { recursive: true, force: true });
  } catch {}

  // 从 manifest 移除
  manifest.items.splice(idx, 1);
  saveManifest(kind, manifest);

  // skill: 从 _registry.json 移除
  if (kind === 'skills') {
    removeSkillRegistryEntry(id);
  }
  // mcp: 从 mcp/_registry.json 移除
  if (kind === 'mcps') {
    removeMcpConfigEntry(id);
  }

  // 刷新 matcher 缓存
  refreshRegistry();

  return { ok: true, message: `${item.name} 已卸载` };
}

function removeSkillRegistryEntry(id: string): void {
  try {
    const base = getDirname();
    const regPath = join(base, '..', '..', 'core', 'skills', '_registry.json');
    if (!existsSync(regPath)) return;
    const reg = JSON.parse(readFileSync(regPath, 'utf-8'));
    if (!reg.skills) return;
    reg.skills = reg.skills.filter((s: any) => s.id !== id);
    writeFileSync(regPath, JSON.stringify(reg, null, 2), 'utf-8');
  } catch {}
}

function removeMcpConfigEntry(id: string): void {
  try {
    const base = getDirname();
    const cfgPath = join(base, '..', '..', 'core', 'mcp', '_registry.json');
    if (!existsSync(cfgPath)) return;
    const reg = JSON.parse(readFileSync(cfgPath, 'utf-8'));
    if (!reg.mcps) return;
    reg.mcps = reg.mcps.filter((m: any) => m.id !== id);
    writeFileSync(cfgPath, JSON.stringify(reg, null, 2), 'utf-8');
  } catch {}
}

function getDirname(): string {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return __dirname as string;
  }
}
