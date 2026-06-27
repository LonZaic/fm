// ============================================================
// /api/config — 提供商配置
// ============================================================
import { loadConfig, saveConfig, setProviderKey, BUILTIN_PROVIDERS, getActiveProvider } from '../config-store.js'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  })
}

export async function configHandler(req: Request): Promise<Response> {
  // GET /api/config
  if (req.method === 'GET') {
    const config = await loadConfig()
    const active = await getActiveProvider()
    return json({
      activeProvider: config.provider || '',
      hasKey: !!active?.apiKey,
      providers: Object.fromEntries(
        Object.entries(BUILTIN_PROVIDERS).map(([id, p]) => [
          id,
          { name: p.name, baseURL: p.baseURL, model: p.model, isActive: id === config.provider },
        ])
      ),
    })
  }

  // POST /api/config — 设置提供商、Key 和模型
  if (req.method === 'POST') {
    const body = await req.json() as { provider: string; apiKey: string; model?: string }
    if (!body.provider || !body.apiKey) {
      return json({ error: '缺少 provider 或 apiKey' }, 400)
    }
    try {
      await setProviderKey(body.provider, body.apiKey, body.model)
      return json({ ok: true, provider: body.provider, model: body.model })
    } catch (e: any) {
      return json({ error: e.message }, 400)
    }
  }

  return json({ error: 'Method Not Allowed' }, 405)
}
