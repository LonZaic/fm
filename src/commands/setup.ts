// ════════════════════════════════════════════════════════════
// /setup — API 配置引导（通过 store 添加 SystemCard）
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { getApiConfig, saveApiConfig, isConfigured, getProviders } from '../services/configService.ts';

export const setupCommand: CommandDef = {
  name: 'setup',
  description: '配置 API 密钥和模型',
  handler: async (ctx) => {
    const current = await getApiConfig();
    const providers = getProviders();
    const lines: string[] = [];

    if (current) {
      lines.push(`当前 API Key: ${current.apiKey.slice(0, 8)}…${current.apiKey.slice(-4)}`);
      lines.push(`当前 Base URL: ${current.baseURL}`);
      lines.push(`当前模型: ${current.model}`);
    } else {
      lines.push('尚未配置');
    }
    lines.push('');
    lines.push('可用服务商:');
    providers.forEach((p, i) => {
      lines.push(`  ${i + 1}. ${p.id} (${p.name})`);
    });
    lines.push('');
    lines.push('请在配置文件中手动填写，或运行 fm setup 命令行工具');
    ctx.store?.addSystemCard(lines.join('\n'));
  },
};

/** 启动时检查配置 */
export async function ensureConfigured(): Promise<boolean> {
  return await isConfigured();
}
