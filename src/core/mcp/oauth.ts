// ════════════════════════════════════════════════════════════
// core/mcp/oauth.ts — MCP OAuth 客户端
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code services/mcp/ 的 OAuth 流程：
//   1. 启动本地回调服务器（http://localhost:port/callback）
//   2. 打开浏览器到授权 URL
//   3. 等待用户授权回调，拿到 code
//   4. 用 code 换 access_token + refresh_token
//   5. 持久化 token，过期用 refresh_token 续
//
// 用于需要 OAuth 的 MCP server（如 GitHub、Notion、Slack）
// ════════════════════════════════════════════════════════════
import { createServer, type Server } from 'http';
import { existsSync, mkdirSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { homedir } from 'os';
import { randomBytes } from 'crypto';

const TOKENS_DIR = join(homedir(), '.forgemeteor', 'mcp-tokens');
const TOKENS_FILE = join(TOKENS_DIR, 'tokens.json');

export interface OAuthConfig {
  clientId: string;
  clientSecret?: string;
  authorizeUrl: string;
  tokenUrl: string;
  redirectUri: string;
  scopes: string[];
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;  // 时间戳
  tokenType: string;
  scope?: string;
}

export interface StoredTokens {
  [serverId: string]: OAuthTokens;
}

// ─── 持久化 ───────────────────────────────────────────────

let tokenStore: StoredTokens = {};

async function loadTokens(): Promise<void> {
  try {
    if (!existsSync(TOKENS_FILE)) return;
    const raw = await readFile(TOKENS_FILE, 'utf-8');
    tokenStore = JSON.parse(raw) as StoredTokens;
  } catch {
    tokenStore = {};
  }
}

async function saveTokens(): Promise<void> {
  if (!existsSync(TOKENS_DIR)) {
    mkdirSync(TOKENS_DIR, { recursive: true });
  }
  await writeFile(TOKENS_FILE, JSON.stringify(tokenStore, null, 2), 'utf-8');
}

/** 获取某 server 的 token */
export async function getTokens(serverId: string): Promise<OAuthTokens | null> {
  if (Object.keys(tokenStore).length === 0) await loadTokens();
  const t = tokenStore[serverId];
  if (!t) return null;
  // 检查过期
  if (t.expiresAt < Date.now() && t.refreshToken) {
    const refreshed = await refreshTokens(serverId, t.refreshToken);
    if (refreshed) return refreshed;
  }
  return t;
}

/** 保存 token */
export async function setTokens(serverId: string, tokens: OAuthTokens): Promise<void> {
  tokenStore[serverId] = tokens;
  await saveTokens();
}

/** 删除 token */
export async function clearTokens(serverId: string): Promise<void> {
  delete tokenStore[serverId];
  await saveTokens();
}

// ─── 授权流程 ─────────────────────────────────────────────

/**
 * 完整 OAuth 授权码流程
 * 1. 启动本地回调服务器
 * 2. 生成授权 URL，由调用方打开浏览器
 * 3. 等待回调拿到 code
 * 4. 用 code 换 token
 */
export async function authorize(
  serverId: string,
  config: OAuthConfig,
): Promise<OAuthTokens> {
  const state = randomBytes(16).toString('hex');

  // 启动本地回调服务器
  const { code, server } = await waitForCallback(config.redirectUri, state);

  // 用 code 换 token
  const tokens = await exchangeCodeForToken(config, code);

  await setTokens(serverId, tokens);
  server.close();

  return tokens;
}

/** 启动本地 HTTP 服务器等待回调 */
function waitForCallback(redirectUri: string, expectedState: string): Promise<{ code: string; server: Server }> {
  return new Promise((resolve, reject) => {
    const url = new URL(redirectUri);
    const port = parseInt(url.port || '8080', 10);

    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', redirectUri);
      const code = reqUrl.searchParams.get('code');
      const state = reqUrl.searchParams.get('state');
      const error = reqUrl.searchParams.get('error');

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h1>授权失败</h1><p>${error}</p>`);
        server.close();
        reject(new Error(`OAuth 失败: ${error}`));
        return;
      }

      if (code && state === expectedState) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>授权成功</h1><p>请回到终端</p>');
        resolve({ code, server });
      } else {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>状态不匹配</h1>');
      }
    });

    server.listen(port, () => {
      // 超时
      setTimeout(() => {
        server.close();
        reject(new Error('OAuth 授权超时（5 分钟）'));
      }, 5 * 60_000);
    });
  });
}

/** 用 code 换 token */
async function exchangeCodeForToken(config: OAuthConfig, code: string): Promise<OAuthTokens> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
  });
  if (config.clientSecret) {
    body.set('client_secret', config.clientSecret);
  }

  const resp = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`换 token 失败: ${resp.status} ${text}`);
  }

  const data = await resp.json() as any;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    tokenType: data.token_type ?? 'Bearer',
    scope: data.scope,
  };
}

/** 用 refresh_token 续 token */
async function refreshTokens(serverId: string, refreshToken: string): Promise<OAuthTokens | null> {
  const config = await getConfig(serverId);
  if (!config) return null;

  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: config.clientId,
    });
    if (config.clientSecret) {
      body.set('client_secret', config.clientSecret);
    }

    const resp = await fetch(config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!resp.ok) return null;

    const data = await resp.json() as any;
    const tokens: OAuthTokens = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      tokenType: data.token_type ?? 'Bearer',
      scope: data.scope,
    };
    await setTokens(serverId, tokens);
    return tokens;
  } catch {
    return null;
  }
}

// ─── 配置存储（OAuth config 也持久化） ─────────────────────

const CONFIGS_FILE = join(TOKENS_DIR, 'oauth-configs.json');
let oauthConfigs: Record<string, OAuthConfig> = {};

async function loadConfigs(): Promise<void> {
  try {
    if (!existsSync(CONFIGS_FILE)) return;
    const raw = await readFile(CONFIGS_FILE, 'utf-8');
    oauthConfigs = JSON.parse(raw);
  } catch {
    oauthConfigs = {};
  }
}

async function saveConfigs(): Promise<void> {
  if (!existsSync(TOKENS_DIR)) {
    mkdirSync(TOKENS_DIR, { recursive: true });
  }
  await writeFile(CONFIGS_FILE, JSON.stringify(oauthConfigs, null, 2), 'utf-8');
}

export async function setConfig(serverId: string, config: OAuthConfig): Promise<void> {
  if (Object.keys(oauthConfigs).length === 0) await loadConfigs();
  oauthConfigs[serverId] = config;
  await saveConfigs();
}

export async function getConfig(serverId: string): Promise<OAuthConfig | null> {
  if (Object.keys(oauthConfigs).length === 0) await loadConfigs();
  return oauthConfigs[serverId] ?? null;
}

/** 构造授权 URL */
export function buildAuthorizeUrl(config: OAuthConfig, state: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scopes.join(' '),
    state,
  });
  return `${config.authorizeUrl}?${params.toString()}`;
}
