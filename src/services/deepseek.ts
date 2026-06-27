// ════════════════════════════════════════════════════════════
// services/deepseek.ts — DeepSeek 官方接口（余额查询 + token 追踪）
// ════════════════════════════════════════════════════════════
// DeepSeek 官方接口：
//   - GET /user/balance  查询账户余额（总余额 + 未过期余额）
//   - POST /chat/completions  聊天（已在 api-client.ts 实现）
//
// 余额单位：CNY（人民币）
// ════════════════════════════════════════════════════════════
import { getActiveProvider } from '../core/config-store.ts';

export interface DeepSeekBalance {
  isAvailable: boolean;     // 账户是否可用
  balance: number;          // 总余额（CNY）
  granted: number;          // 赠送余额
  toppedUp: number;         // 充值余额
}

/** 查询 DeepSeek 账户余额 */
export async function fetchDeepSeekBalance(): Promise<DeepSeekBalance | null> {
  const provider = await getActiveProvider();
  if (!provider) {
    console.warn('[balance] 无 active provider，跳过余额查询');
    return null;
  }

  // 只对 DeepSeek 官方接口查询余额（其他 provider 没有标准余额接口）
  const isDeepSeek = provider.baseURL.includes('api.deepseek.com');
  if (!isDeepSeek) {
    console.warn(`[balance] 当前 provider 非 DeepSeek（baseURL=${provider.baseURL}），不查余额`);
    return null;
  }

  try {
    const resp = await fetch(`${provider.baseURL}/user/balance`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${provider.apiKey}`,
      },
    });
    if (!resp.ok) {
      console.warn(`[balance] DeepSeek 接口返回 ${resp.status} ${resp.statusText}（检查 API key 是否有效）`);
      return null;
    }
    const data = await resp.json() as any;
    const rawBalance = data.balance_infos?.[0]?.total_balance ?? 0;
    return {
      isAvailable: data.is_available ?? true,
      balance: typeof rawBalance === 'string' ? parseFloat(rawBalance) : Number(rawBalance),
      granted: Number(data.balance_infos?.[0]?.granted_balance ?? 0),
      toppedUp: Number(data.balance_infos?.[0]?.topped_up_balance ?? 0),
    };
  } catch (err) {
    console.warn(`[balance] 请求 DeepSeek 余额失败：${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** DeepSeek 计价（CNY / 百万 token）*/
export const DEEPSEEK_PRICING = {
  'deepseek-chat': {
    input: 1,           // 输入 ¥1/M token（未命中 cache）
    inputCached: 0.1,   // 命中 cache 后输入 ¥0.1/M
    output: 2,          // 输出 ¥2/M token
  },
  'deepseek-reasoner': {
    input: 4,
    inputCached: 1,
    output: 16,
  },
} as const;

/** 根据模型和 token 用量计算成本（CNY）*/
export function calcCostCny(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheHitTokens = 0,
): number {
  const pricing = (DEEPSEEK_PRICING as any)[model] ?? DEEPSEEK_PRICING['deepseek-chat'];
  const cacheMissTokens = Math.max(0, inputTokens - cacheHitTokens);
  const cost =
    (cacheMissTokens / 1_000_000) * pricing.input +
    (cacheHitTokens / 1_000_000) * pricing.inputCached +
    (outputTokens / 1_000_000) * pricing.output;
  return Math.round(cost * 10000) / 10000; // 保留 4 位小数
}

/** 格式化余额（CNY）*/
export function formatBalance(cny: number | string): string {
  const n = typeof cny === 'string' ? parseFloat(cny) : cny;
  if (!isFinite(n)) return '¥?';
  if (n >= 100) return `¥${n.toFixed(0)}`;
  if (n >= 1) return `¥${n.toFixed(2)}`;
  return `¥${n.toFixed(4)}`;
}
