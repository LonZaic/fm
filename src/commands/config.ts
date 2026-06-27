// ════════════════════════════════════════════════════════════
// commands/config.ts — / 配置内置模型（选服务商 → 输入模型名 → 输入 apiKey）
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { BUILTIN_PROVIDERS } from '../services/configService.ts';

export const configCommand: CommandDef = {
  name: 'config',
  description: '配置内置模型（选服务商 → 模型名 → apiKey）',
  aliases: ['setup-model'],
  handler: async (ctx) => {
    const providers = Object.entries(BUILTIN_PROVIDERS).map(([id, p]) => ({
      providerId: id,
      name: p.name,
      baseURL: p.baseURL,
      model: p.model,
    }));
    ctx.store?.dispatch({
      type: 'setMeta',
      patch: { configWizard: { providers, step: 'provider' } } as any,
    });
  },
};
