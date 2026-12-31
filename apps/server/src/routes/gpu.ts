import { Hono } from 'hono';
import { prisma } from '../db/client';
import { getSecret } from '../services/secrets';

export const gpuRoutes = new Hono();

export async function getGatewayTarget(): Promise<{ url: string; apiKey: string } | null> {
  const cfg = await prisma.appConfig.findUnique({ where: { key: 'colab_gateway_url' } });
  let url = '';
  if (cfg) {
    try {
      const parsed = JSON.parse(cfg.valueJson);
      url = String(parsed?.url ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/, '');
    } catch {}
  }
  if (!url) {
    const colabProfile = await prisma.modelProfile.findFirst({ where: { providerType: 'colab' } });
    if (colabProfile?.baseUrl) {
      url = colabProfile.baseUrl.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
    }
  }
  if (!url || !/^https?:\/\//i.test(url)) return null;

  const apiKey = getSecret('GATEWAY_API_KEY') || getSecret('api_key_custom');
  return { url, apiKey };
}

export async function gatewayFetch(
  target: { url: string; apiKey: string },
  pathname: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<Response> {
  const headers: Record<string, string> = {
    'ngrok-skip-browser-warning': 'true',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (target.apiKey) headers.Authorization = `Bearer ${target.apiKey}`;
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(`${target.url}${pathname}`, { ...init, headers, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function activateProfileForColabModel(key: string, gatewayUrl: string) {
  const existing = await prisma.modelProfile.findFirst({
    where: { OR: [{ colabModelKey: key }, { name: key }] },
  });
  let profileId = existing?.id;

  if (!profileId) {
    const defaultPreset = await prisma.preset.findFirst();
    const created = await prisma.modelProfile.create({
      data: {
        name: key,
        providerType: 'colab',
        baseUrl: `${gatewayUrl}/v1`,
        secretKeyName: 'api_key_custom',
        modelId: key,
        colabModelKey: key,
        presetId: defaultPreset?.id ?? null,
      },
    });
    profileId = created.id;
  } else {
    // Keep gateway URL synced in case the tunnel domain changed
    await prisma.modelProfile.update({
      where: { id: profileId },
      data: { colabModelKey: key, baseUrl: `${gatewayUrl}/v1`, providerType: 'colab' },
    });
  }

  await prisma.modelProfile.updateMany({ data: { isActive: false } });
  return prisma.modelProfile.update({
    where: { id: profileId },
    data: { isActive: true },
    include: { preset: true },
  });
}

gpuRoutes.get('/gpu/status', async (c) => {
  const target = await getGatewayTarget();
  if (!target) {
    return c.json({ configured: false, online: false, locked: false });
  }
  try {
    const res = await gatewayFetch(target, '/__status', {}, 4500);
    if (res.status === 401) {
      return c.json({
        configured: true,
        online: true,
        unauthorized: true,
        endpoint: target.url,
        error: 'Gateway rejected GATEWAY_API_KEY (401)',
      });
    }
    if (!res.ok) {
      return c.json({
        configured: true,
        online: false,
        endpoint: target.url,
        error: `HTTP ${res.status}`,
      });
    }
    const data = await res.json();
    return c.json({
      configured: true,
      online: true,
      locked: Boolean(target.apiKey),
      endpoint: data.endpoint || target.url,
      llm: data.llm ?? null,
      media: data.media ?? null,
      busy: Boolean(data.busy),
      busyLabel: data.busy_label ?? null,
      lastError: data.last_error ?? null,
      gpu: data.gpu ?? null,
      availableLlms: data.available_llms ?? [],
      availableMedia: data.available_media ?? [],
    });
  } catch {
    return c.json({ configured: true, online: false, endpoint: target.url });
  }
});

gpuRoutes.post('/gpu/llm', async (c) => {
  const target = await getGatewayTarget();
  if (!target) return c.json({ error: 'Colab gateway URL not configured in Profiles → Connections.' }, 400);
  const body = await c.req.json().catch(() => ({}));
  const key = String(body?.key ?? '').trim();
  const vision = Boolean(body?.vision);
  if (!key) return c.json({ error: 'Model key is required' }, 400);

  try {
    const res = await gatewayFetch(target, '/__admin/llm', {
      method: 'POST',
      body: JSON.stringify({ key, vision }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return c.json({ error: data?.error || `Gateway HTTP ${res.status}` }, res.status as any);
    }
    const activeProfile = await activateProfileForColabModel(key, target.url);
    return c.json({ ok: true, status: data.status ?? 'loading', key, activeProfile });
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Could not reach Colab gateway' }, 502);
  }
});

gpuRoutes.post('/gpu/media', async (c) => {
  const target = await getGatewayTarget();
  if (!target) return c.json({ error: 'Colab gateway URL not configured in Profiles → Connections.' }, 400);
  const body = await c.req.json().catch(() => ({}));
  const key = String(body?.key ?? '').trim();
  if (!key) return c.json({ error: 'Media model key is required' }, 400);

  try {
    const res = await gatewayFetch(target, '/__admin/media', {
      method: 'POST',
      body: JSON.stringify({ key }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return c.json({ error: data?.error || `Gateway HTTP ${res.status}` }, res.status as any);
    }
    return c.json({ ok: true, status: data.status ?? 'loading', key });
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Could not reach Colab gateway' }, 502);
  }
});

gpuRoutes.post('/gpu/stop', async (c) => {
  const target = await getGatewayTarget();
  if (!target) return c.json({ error: 'Colab gateway URL not configured.' }, 400);
  const body = await c.req.json().catch(() => ({}));
  const stopTarget = String(body?.target ?? 'all');
  try {
    const res = await gatewayFetch(target, '/__admin/stop', {
      method: 'POST',
      body: JSON.stringify({ target: stopTarget }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return c.json({ error: data?.error || `Gateway HTTP ${res.status}` }, res.status as any);
    return c.json({ ok: true, target: stopTarget });
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Could not reach Colab gateway' }, 502);
  }
});

gpuRoutes.get('/gpu/logs', async (c) => {
  const target = await getGatewayTarget();
  if (!target) return c.json({ error: 'Colab gateway URL not configured.' }, 400);
  const lines = Number(c.req.query('lines') ?? 80);
  try {
    const res = await gatewayFetch(target, `/__admin/logs?lines=${Math.max(10, Math.min(lines, 300))}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return c.json({ error: data?.error || `Gateway HTTP ${res.status}` }, res.status as any);
    return c.json(data);
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Could not reach Colab gateway' }, 502);
  }
});

gpuRoutes.post('/gpu/shutdown', async (c) => {
  const target = await getGatewayTarget();
  if (!target) return c.json({ error: 'Colab gateway URL not configured.' }, 400);
  try {
    const res = await gatewayFetch(target, '/__colab_shutdown', { method: 'POST' }, 5000);
    if (!res.ok) return c.json({ error: `Gateway HTTP ${res.status}` }, res.status as any);
    return c.json({ ok: true, status: 'shutting_down' });
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Could not reach Colab gateway' }, 502);
  }
});
