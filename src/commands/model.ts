// ════════════════════════════════════════════════════════════
// commands/model.ts — /model 切换模型(跨 Provider)
// ════════════════════════════════════════════════════════════
// 用法:
//   /model                      列出所有 Provider 的模型,进入选择模式(可跨 provider 切换)
//   /model <模型名>              在当前 Provider 上切模型
//   /model <providerId>          切换激活 Provider(模型用其已配置/默认模型)
//   /model <providerId> <模型名>  切换 Provider 并指定模型
//
// 模型列表来源: provider registry(内置 + 第三方),不再只读 PROVIDER_MODELS。
// 切换时若目标 Provider 在 config 里没有凭证条目,用 provider.defaultCredentials
// bootstrap 一个(apiKey 为空,用户后续 / 配置 Key)。
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { loadConfig, saveConfig, BUILTIN_PROVIDERS, PROVIDER_MODELS } from '../services/configService.ts';
import { setRuntimeModel } from '../core/config.ts';
import { ensureProvidersLoaded, list as listProviders, get as getProvider } from '../core/provider/index.ts';

export const modelCommand: CommandDef = {
  name: 'model',
  description: '切换模型（/model 或 /model 模型名 或 /model providerId [模型名]）',
  handler: async (ctx) => {
    const args = ctx.args ?? [];

    // 确保内置 + 第三方 Provider 已注册,才能列模型/校验 providerId
    await ensureProvidersLoaded();

    // ── /model <providerId> [模型名] — 显式指定 provider ──
    if (args.length >= 1) {
      const first = args[0]!;
      const providerById = getProvider(first);
      // 只有当 first 确实是已注册 provider id 时才走 provider 切换分支;
      // 否则当作"当前 provider 的模型名"处理(向后兼容旧用法 /model deepseek-v4-pro)
      if (providerById) {
        const config = await loadConfig();
        const targetModel = args[1] ?? config.providers[first]?.model ?? providerById.defaultCredentials?.model ?? providerById.models[0]?.id;
        if (!targetModel) {
          ctx.store?.addErrorCard(`Provider ${first} 没有可用模型`);
          return;
        }
        // bootstrap 凭证条目(若缺失)
        if (!config.providers[first]) {
          const dc = providerById.defaultCredentials;
          config.providers[first] = {
            name: providerById.name,
            baseURL: dc?.baseURL ?? '',
            apiKey: '',
            model: targetModel,
          };
        } else {
          config.providers[first]!.model = targetModel;
        }
        config.provider = first;
        await saveConfig(config);
        setRuntimeModel(targetModel);
        ctx.store?.dispatch({ type: 'setMeta', patch: { model: targetModel } });
        ctx.store?.addSystemCard(`已切换到 ${providerById.name} · ${targetModel}${config.providers[first]!.apiKey ? '' : '（未配置 API Key,请用 / 配置）'}`);
        return;
      }
      // first 不是 provider id → 当作当前 provider 的模型名
      const config = await loadConfig();
      if (!config.provider || !config.providers[config.provider]) {
        ctx.store?.addErrorCard('请先 / 配置服务商');
        return;
      }
      config.providers[config.provider]!.model = first;
      await saveConfig(config);
      setRuntimeModel(first);  // 同步到运行时，确保后续所有任务用此模型
      ctx.store?.dispatch({ type: 'setMeta', patch: { model: first } });
      ctx.store?.addSystemCard(`模型已切换为 ${first}`);
      return;
    }

    // ── /model — 列出所有 Provider 的模型,进入选择模式 ──
    const config = await loadConfig();
    const providers = listProviders();
    if (providers.length === 0) {
      ctx.store?.addSystemCard('没有可用的 Provider,请用 / 配置');
      return;
    }

    // 构造跨 provider 的模型列表,每个条目带 providerId/name/baseURL 供 ModelPicker 切换
    // 优先排当前 provider,其余按 id 排序;每个 provider 内模型按声明顺序
    const currentProviderId = config.provider;
    const sorted = [...providers].sort((a, b) => {
      if (a.id === currentProviderId) return -1;
      if (b.id === currentProviderId) return 1;
      return a.id.localeCompare(b.id);
    });

    const models: { providerId: string; name: string; model: string; baseURL: string }[] = [];
    for (const p of sorted) {
      // baseURL: 已配置凭证用凭证里的,否则用 defaultCredentials,再否则留空
      const confBaseURL = config.providers[p.id]?.baseURL ?? p.defaultCredentials?.baseURL ?? '';
      // 该 provider 模型列表: 优先用 registry 的 models;若空则回退 PROVIDER_MODELS(兼容旧配置)
      const modelIds = p.models.length > 0
        ? p.models.map(m => m.id)
        : (PROVIDER_MODELS[p.id] ?? (config.providers[p.id]?.model ? [config.providers[p.id]!.model] : []));
      for (const mId of modelIds) {
        models.push({
          providerId: p.id,
          name: p.name,
          model: mId,
          baseURL: confBaseURL,
        });
      }
    }

    if (models.length === 0) {
      ctx.store?.addSystemCard('没有可选模型,请先 / 配置服务商');
      return;
    }

    ctx.store?.dispatch({
      type: 'setMeta',
      patch: { modelPicker: models } as any,
    });
  },
};
