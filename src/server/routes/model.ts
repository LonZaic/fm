// ════════════════════════════════════════════════════════════
// routes/model.ts — 模型 & Provider 列表
// ════════════════════════════════════════════════════════════
// GET /api/models     列出所有可用模型（跨 provider 平铺）
// GET /api/providers  列出所有已注册 provider
//
// 借鉴 opencode /provider、/model 路由：返回结构化数据供 IDE 渲染下拉框。
// ════════════════════════════════════════════════════════════
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, type RouteMatch } from '../server.ts';
import { ensureProvidersLoaded, list, listModels, getActive } from '../../core/provider/index.ts';
import { loadConfig } from '../../core/config-store.ts';

export const modelRoute = {
  /** GET /api/models — 列出所有模型（跨 provider 平铺） */
  async listModels(_req: IncomingMessage, res: ServerResponse, _match: RouteMatch): Promise<void> {
    await ensureProvidersLoaded();
    const models = listModels();
    const active = await getActive();
    const config = await loadConfig();
    const activeModel = active ? (config.providers[active.id]?.model || active.models[0]?.id || '') : '';

    json(res, 200, {
      models: models.map((m) => ({
        id: m.id,
        name: m.name,
        providerId: m.providerId,
        isActive: active?.id === m.providerId && activeModel === m.id,
      })),
      active: active
        ? {
            providerId: active.id,
            providerName: active.name,
            modelId: activeModel,
          }
        : null,
      total: models.length,
    });
  },

  /** GET /api/providers — 列出所有已注册 provider */
  async listProviders(_req: IncomingMessage, res: ServerResponse, _match: RouteMatch): Promise<void> {
    await ensureProvidersLoaded();
    const providers = list();
    const active = await getActive();

    json(res, 200, {
      providers: providers.map((p) => ({
        id: p.id,
        name: p.name,
        builtin: p.builtin,
        modelCount: p.models.length,
        models: p.models.map((m) => ({ id: m.id, name: m.name })),
        defaultCredentials: p.defaultCredentials
          ? { baseURL: p.defaultCredentials.baseURL, model: p.defaultCredentials.model }
          : null,
        isActive: active?.id === p.id,
      })),
      activeId: active?.id ?? null,
      total: providers.length,
    });
  },
};
