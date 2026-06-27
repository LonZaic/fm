// ════════════════════════════════════════════════════════════
// core/mcp/marketplace.ts — MCP 工具市场目录
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code 的 marketplace 概念：
//   - 内置一个目录清单，列出常见 MCP server
//   - 用户 /mcp install <name> 一键安装
//   - 支持从远程 registry 拉，也支持本地清单
//
// 清单结构：硬编码常见 server + 可选远程更新
// ════════════════════════════════════════════════════════════

export interface MarketplaceEntry {
  /** 唯一 ID */
  id: string;
  /** 显示名 */
  name: string;
  /** 描述 */
  description: string;
  /** 安装方式 */
  install: {
    type: 'npm' | 'binary' | 'docker' | 'stdio';
    /** npm: 包名 / binary: 命令 / docker: 镜像 */
    package: string;
    /** 启动命令 */
    command: string;
    /** 启动参数 */
    args?: string[];
    /** 环境变量 */
    env?: Record<string, string>;
  };
  /** 是否需要 OAuth */
  requiresOAuth?: boolean;
  /** OAuth 配置（如需） */
  oauthConfig?: {
    clientId: string;
    authorizeUrl: string;
    tokenUrl: string;
    scopes: string[];
  };
  /** 标签 */
  tags: string[];
  /** 官方链接 */
  homepage?: string;
}

/** 内置市场清单 */
const BUILTIN_MARKETPLACE: MarketplaceEntry[] = [
  {
    id: 'filesystem',
    name: 'Filesystem',
    description: '文件系统读写操作（已内置）',
    install: { type: 'stdio', package: '', command: 'builtin', args: [] },
    tags: ['filesystem', 'builtin'],
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'GitHub 仓库、PR、Issue 操作',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-github',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' },
    },
    requiresOAuth: false,
    tags: ['github', 'git', 'vcs'],
    homepage: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Notion 文档、数据库操作',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-notion',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-notion'],
      env: { NOTION_TOKEN: '${NOTION_TOKEN}' },
    },
    requiresOAuth: false,
    tags: ['notion', 'docs'],
    homepage: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Slack 消息、频道操作',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-slack',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-slack'],
      env: { SLACK_TOKEN: '${SLACK_TOKEN}' },
    },
    requiresOAuth: false,
    tags: ['slack', 'chat'],
    homepage: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'sqlite',
    name: 'SQLite',
    description: '本地 SQLite 数据库查询',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-sqlite',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-sqlite', '--db-path', './data.db'],
    },
    tags: ['database', 'sqlite'],
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    description: 'PostgreSQL 数据库查询',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-postgres',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-postgres'],
      env: { DATABASE_URL: '${DATABASE_URL}' },
    },
    tags: ['database', 'postgres'],
  },
  {
    id: 'puppeteer',
    name: 'Puppeteer',
    description: '浏览器自动化、截图、爬虫',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-puppeteer',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-puppeteer'],
    },
    tags: ['browser', 'automation'],
  },
  {
    id: 'memory',
    name: 'Memory',
    description: '长期记忆存储（kv 存储）',
    install: {
      type: 'npm',
      package: '@modelcontextprotocol/server-memory',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-memory'],
    },
    tags: ['memory', 'storage'],
  },
];

// ─── 查询 ─────────────────────────────────────────────────

/** 列出市场所有可用 server */
export function listMarketplace(): MarketplaceEntry[] {
  return BUILTIN_MARKETPLACE;
}

/** 按 ID 查找 */
export function findInMarketplace(id: string): MarketplaceEntry | undefined {
  return BUILTIN_MARKETPLACE.find((e) => e.id === id || e.name.toLowerCase() === id.toLowerCase());
}

/** 按标签过滤 */
export function searchMarketplace(query: string): MarketplaceEntry[] {
  const q = query.toLowerCase();
  return BUILTIN_MARKETPLACE.filter(
    (e) =>
      e.name.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.tags.some((t) => t.includes(q)),
  );
}

/** 获取市场摘要文本 */
export function getMarketplaceSummary(): string {
  const lines = BUILTIN_MARKETPLACE.map((e) => {
    const tags = e.tags.map((t) => `#${t}`).join(' ');
    const oauth = e.requiresOAuth ? ' · 需OAuth' : '';
    return `  ${e.id} · ${e.name} · ${e.description}${oauth}\n    ${tags}`;
  });
  return `MCP Marketplace (${BUILTIN_MARKETPLACE.length}):\n${lines.join('\n')}`;
}
