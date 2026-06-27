// ════════════════════════════════════════════════════════════
// core/apiErrors.ts — API 错误识别 + 友好提示
// ════════════════════════════════════════════════════════════
// 把 HTTP 状态码 + 响应体转成用户能看懂的中文提示，
// 区分欠费/限流/未授权/网络/服务端等场景。
// ════════════════════════════════════════════════════════════

export interface ApiErrorInfo {
  /** 错误类别 */
  kind:
    | 'insufficient_balance'  // 欠费/余额不足
    | 'rate_limited'          // 限流
    | 'unauthorized'          // 未授权/key 失效
    | 'forbidden'             // 禁止访问
    | 'not_found'             // 模型/端点不存在
    | 'server_error'          // 服务端错误
    | 'network'              // 网络错误
    | 'unknown';             // 未知
  /** HTTP 状态码 */
  status: number;
  /** 友好提示（给用户看） */
  friendly: string;
  /** 原始错误信息 */
  raw: string;
  /** 是否可重试 */
  retryable: boolean;
}

/** 解析 API 错误 */
export function parseApiError(status: number, body: string): ApiErrorInfo {
  const raw = body.slice(0, 300);
  const lower = body.toLowerCase();

  // 欠费/余额不足：402 + 关键词
  if (status === 402 ||
      lower.includes('insufficient') ||
      lower.includes('balance') ||
      lower.includes('余额不足') ||
      lower.includes('欠费') ||
      lower.includes('no enough') ||
      lower.includes('quota')) {
    return {
      kind: 'insufficient_balance',
      status,
      friendly: '账户余额不足（欠费）\n请登录 DeepSeek 平台充值后重试\n平台: https://platform.deepseek.com',
      raw,
      retryable: false,
    };
  }

  // 限流：429
  if (status === 429 || lower.includes('rate limit') || lower.includes('too many')) {
    return {
      kind: 'rate_limited',
      status,
      friendly: '请求过于频繁（被限流）\n请等待几秒后重试',
      raw,
      retryable: true,
    };
  }

  // 未授权：401
  if (status === 401 || lower.includes('unauthorized') || lower.includes('invalid api key') || lower.includes('invalid key')) {
    return {
      kind: 'unauthorized',
      status,
      friendly: 'API Key 无效或未配置\n请用 /config 设置正确的 API Key',
      raw,
      retryable: false,
    };
  }

  // 禁止访问：403
  if (status === 403 || lower.includes('forbidden')) {
    return {
      kind: 'forbidden',
      status,
      friendly: '禁止访问（权限不足）\n可能是 Key 无权访问该模型',
      raw,
      retryable: false,
    };
  }

  // 不存在：404
  if (status === 404) {
    return {
      kind: 'not_found',
      status,
      friendly: '接口或模型不存在（404）\n请检查模型名是否正确',
      raw,
      retryable: false,
    };
  }

  // 服务端错误：5xx
  if (status >= 500) {
    return {
      kind: 'server_error',
      status,
      friendly: `服务端错误（${status}）\nDeepSeek 服务暂时不可用，请稍后重试`,
      raw,
      retryable: true,
    };
  }

  return {
    kind: 'unknown',
    status,
    friendly: `API 错误 ${status}`,
    raw,
    retryable: false,
  };
}

/** 把 ApiErrorInfo 转成 Error 抛出（保留 friendly 在 message） */
export function throwApiError(status: number, body: string): never {
  const info = parseApiError(status, body);
  const err = new Error(`[${info.kind}] ${info.friendly}\n原始: ${info.raw}`);
  (err as any).apiErrorInfo = info;
  throw err;
}

/** 从捕获的 error 中提取 ApiErrorInfo（如有） */
export function getApiErrorInfo(err: unknown): ApiErrorInfo | null {
  if (err && typeof err === 'object' && 'apiErrorInfo' in err) {
    return (err as any).apiErrorInfo as ApiErrorInfo;
  }
  return null;
}
