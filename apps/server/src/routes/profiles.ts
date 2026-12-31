import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { ASSETS_DIR, prisma } from '../db/client';
import {
  activateSecretEntry,
  addSecretEntry,
  deleteSecretEntry,
  getSecret,
  listSecretSlots,
  listSecretStatuses,
  setSecret,
} from '../services/secrets';

export const profileRoutes = new Hono();

profileRoutes.get('/profiles', async (c) => {
  const [profiles, presets, personas, configs] = await Promise.all([
    prisma.modelProfile.findMany({ orderBy: { name: 'asc' }, include: { preset: true } }),
    prisma.preset.findMany({ orderBy: { name: 'asc' } }),
    prisma.persona.findMany({ orderBy: { name: 'asc' } }),
    prisma.appConfig.findMany(),
  ]);
  const configMap: Record<string, unknown> = {};
  for (const row of configs) {
    try {
      configMap[row.key] = JSON.parse(row.valueJson);
    } catch {
      configMap[row.key] = {};
    }
  }
  return c.json({
    profiles,
    presets,
    personas,
    config: configMap,
    secrets: listSecretStatuses(),
    secretSlots: listSecretSlots(),
  });
});

profileRoutes.post('/secrets/entry', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const slot = String(body?.slot ?? '').trim();
  const label = String(body?.label ?? '').trim();
  const value = String(body?.value ?? '').trim();
  if (!slot || !value) return c.json({ error: 'slot and value are required' }, 400);
  const entry = addSecretEntry(slot, label, value, true);
  return c.json({ ok: true, entry, secretSlots: listSecretSlots() }, 201);
});

profileRoutes.post('/secrets/:slot/:id/activate', async (c) => {
  const ok = activateSecretEntry(c.req.param('slot'), c.req.param('id'));
  if (!ok) return c.json({ error: 'Key not found' }, 404);
  return c.json({ ok: true, secretSlots: listSecretSlots() });
});

profileRoutes.delete('/secrets/:slot/:id', async (c) => {
  const ok = deleteSecretEntry(c.req.param('slot'), c.req.param('id'));
  if (!ok) return c.json({ error: 'Key not found' }, 404);
  return c.json({ ok: true, secretSlots: listSecretSlots() });
});

profileRoutes.post('/profiles/test', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const profileId = typeof body?.profileId === 'string' ? body.profileId : '';
  const profile = profileId ? await prisma.modelProfile.findUnique({ where: { id: profileId } }) : null;

  const rawBase = String(body?.baseUrl ?? profile?.baseUrl ?? '').trim();
  if (!rawBase) {
    return c.json({ ok: false, latencyMs: 0, models: [], error: 'Base URL is empty.' }, 400);
  }

  const secretKey = String(body?.secretKeyName ?? profile?.secretKeyName ?? '').trim();
  const apiKey =
    (typeof body?.apiKey === 'string' && body.apiKey.trim()) ||
    (secretKey ? getSecret(secretKey) : '') ||
    '';

  const base = rawBase.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const candidates = /\/v\d+$/i.test(base) ? [`${base}/models`] : [`${base}/models`, `${base}/v1/models`];
  const headers: Record<string, string> = { 'ngrok-skip-browser-warning': 'true' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const started = performance.now();
  let lastStatus = 0;
  let lastError = '';

  for (const url of candidates) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await fetch(url, { method: 'GET', headers, signal: ac.signal });
      clearTimeout(timer);
      const latencyMs = Math.round(performance.now() - started);
      lastStatus = res.status;
      if (res.status === 404 && url !== candidates[candidates.length - 1]) {
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return c.json({
          ok: false,
          status: res.status,
          latencyMs,
          models: [],
          error: `HTTP ${res.status}: ${text.slice(0, 160) || res.statusText}`,
        });
      }
      const data = (await res.json().catch(() => null)) as any;
      const rawList: any[] = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.models)
          ? data.models
          : Array.isArray(data)
            ? data
            : [];
      const models = Array.from(
        new Set(
          rawList
            .map((m) => (typeof m === 'string' ? m : String(m?.id ?? m?.name ?? '')))
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ).sort((a, b) => a.localeCompare(b));
      return c.json({ ok: true, status: res.status, latencyMs, models });
    } catch (err: any) {
      clearTimeout(timer);
      lastError = err?.name === 'AbortError' ? 'Timed out (8s)' : (err?.message ?? 'Request failed');
    }
  }

  return c.json({
    ok: false,
    status: lastStatus || undefined,
    latencyMs: Math.round(performance.now() - started),
    models: [],
    error: lastError || 'Connection failed',
  });
});

profileRoutes.post('/profiles', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = String(body?.name ?? '').trim();
  if (!name) return c.json({ error: 'name is required' }, 400);
  const defaultPreset = await prisma.preset.findFirst();
  let secretKeyName = String(
    body?.secretKeyName ?? `api_key_custom`,
  ).trim();
  if (typeof body?.apiKey === 'string' && body.apiKey.trim()) {
    const slot = secretKeyName.includes('::') ? secretKeyName.slice(0, secretKeyName.indexOf('::')) : (secretKeyName || 'api_key_custom');
    const entry = addSecretEntry(slot, String(body?.apiKeyLabel ?? name).trim() || name, body.apiKey.trim(), false);
    secretKeyName = `${slot}::${entry.id}`;
  }
  const profile = await prisma.modelProfile.create({
    data: {
      name,
      providerType: String(body?.providerType ?? 'openai_compat'),
      baseUrl: String(body?.baseUrl ?? ''),
      modelId: String(body?.modelId ?? ''),
      colabModelKey: body?.colabModelKey ? String(body.colabModelKey) : null,
      secretKeyName,
      modelSpell: String(body?.modelSpell ?? ''),
      note: String(body?.note ?? ''),
      presetId: body?.presetId || defaultPreset?.id || null,
    },
    include: { preset: true },
  });
  return c.json(profile, 201);
});

profileRoutes.patch('/profiles/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const existing = await prisma.modelProfile.findUnique({ where: { id } });
  if (!existing) return c.json({ error: 'Profile not found' }, 404);

  let nextSecretKeyName: string | undefined =
    typeof body?.secretKeyName === 'string' ? body.secretKeyName.trim() : undefined;

  if (typeof body?.apiKey === 'string' && body.apiKey.trim()) {
    const rawSlot = nextSecretKeyName || existing.secretKeyName || 'api_key_custom';
    const slot = rawSlot.includes('::') ? rawSlot.slice(0, rawSlot.indexOf('::')) : rawSlot;
    const label = String(body?.apiKeyLabel ?? body?.name ?? existing.name).trim() || existing.name;
    const entry = addSecretEntry(slot, label, body.apiKey.trim(), false);
    nextSecretKeyName = `${slot}::${entry.id}`;
  }

  const updated = await prisma.modelProfile.update({
    where: { id },
    data: {
      ...(typeof body?.name === 'string' ? { name: body.name.trim() } : {}),
      ...(typeof body?.baseUrl === 'string' ? { baseUrl: body.baseUrl.trim() } : {}),
      ...(typeof body?.modelId === 'string' ? { modelId: body.modelId.trim() } : {}),
      ...(typeof body?.modelSpell === 'string' ? { modelSpell: body.modelSpell } : {}),
      ...(typeof body?.note === 'string' ? { note: body.note } : {}),
      ...(typeof body?.providerType === 'string' ? { providerType: body.providerType } : {}),
      ...(nextSecretKeyName !== undefined ? { secretKeyName: nextSecretKeyName } : {}),
      ...(body?.colabModelKey !== undefined ? { colabModelKey: body.colabModelKey || null } : {}),
    },
    include: { preset: true },
  });
  return c.json(updated);
});

profileRoutes.post('/profiles/:id/activate', async (c) => {
  const id = c.req.param('id');
  await prisma.modelProfile.updateMany({ data: { isActive: false } });
  const active = await prisma.modelProfile.update({
    where: { id },
    data: { isActive: true },
    include: { preset: true },
  });
  return c.json(active);
});

profileRoutes.delete('/profiles/:id', async (c) => {
  await prisma.modelProfile.delete({ where: { id: c.req.param('id') } });
  return c.json({ ok: true });
});

profileRoutes.patch('/presets/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const updated = await prisma.preset.update({
    where: { id },
    data: {
      ...(typeof body?.temperature === 'number' ? { temperature: body.temperature } : {}),
      ...(typeof body?.topP === 'number' ? { topP: body.topP } : {}),
      ...(typeof body?.minP === 'number' ? { minP: body.minP } : {}),
      ...(typeof body?.topK === 'number' ? { topK: body.topK } : {}),
      ...(typeof body?.repPen === 'number' ? { repPen: body.repPen } : {}),
      ...(typeof body?.presencePen === 'number' ? { presencePen: body.presencePen } : {}),
      ...(typeof body?.dryMultiplier === 'number' ? { dryMultiplier: body.dryMultiplier } : {}),
      ...(typeof body?.reasoningEffort === 'string' ? { reasoningEffort: body.reasoningEffort } : {}),
      ...(typeof body?.maxTokens === 'number' ? { maxTokens: body.maxTokens } : {}),
      ...(typeof body?.contextSize === 'number' ? { contextSize: body.contextSize } : {}),
      ...(Array.isArray(body?.promptBlocks) ? { promptBlocksJson: JSON.stringify(body.promptBlocks) } : {}),
      ...(Array.isArray(body?.stopStrings) ? { stopStringsJson: JSON.stringify(body.stopStrings) } : {}),
      ...(body?.extraBody !== undefined
        ? { extraBodyJson: typeof body.extraBody === 'string' ? body.extraBody : JSON.stringify(body.extraBody) }
        : {}),
    },
  });
  return c.json(updated);
});

profileRoutes.patch('/config/:key', async (c) => {
  const key = c.req.param('key');
  const body = await c.req.json().catch(() => ({}));
  const row = await prisma.appConfig.upsert({
    where: { key },
    create: { key, valueJson: JSON.stringify(body) },
    update: { valueJson: JSON.stringify(body) },
  });
  return c.json({ key: row.key, value: body });
});

// Set character avatar from gallery (backs up current avatar to gallery)
profileRoutes.post('/characters/:id/set-avatar', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const newPath = String(body?.filePath ?? '').trim();
  if (!newPath) return c.json({ error: 'filePath is required' }, 400);

  const char = await prisma.character.findUnique({ where: { id } });
  if (!char) return c.json({ error: 'Character not found' }, 404);

  if (char.avatarPath && char.avatarPath !== newPath) {
    await prisma.mediaAsset.upsert({
      where: { filePath: char.avatarPath },
      create: { characterId: char.id, filePath: char.avatarPath, kind: 'gallery' },
      update: { characterId: char.id },
    });
  }

  const updated = await prisma.character.update({
    where: { id },
    data: { avatarPath: newPath, chatAvatarPath: null },
  });
  return c.json(updated);
});

// Add external URL or uploaded media file to a character's gallery/stage
profileRoutes.post('/characters/:id/media', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const char = await prisma.character.findUnique({ where: { id } });
  if (!char) return c.json({ error: 'Character not found' }, 404);

  const rawUrl = String(body?.url ?? '').trim();
  const rawData = String(body?.dataUrl ?? '').trim();
  let filePath = '';
  let mimeType = 'image/png';
  let kind = 'gallery';

  if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
    filePath = rawUrl;
    const isVid = /\.(mp4|webm)(\?|$)/i.test(rawUrl);
    mimeType = isVid ? (rawUrl.toLowerCase().includes('.webm') ? 'video/webm' : 'video/mp4') : 'image/png';
    kind = isVid ? 'video' : 'gallery';
  } else if (rawData) {
    const m = /^data:(image|video)\/(png|jpeg|jpg|webp|gif|mp4|webm);base64,(.+)$/i.exec(rawData);
    if (!m) return c.json({ error: 'Unsupported media format' }, 400);
    const ext = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase();
    mimeType = `${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
    kind = m[1].toLowerCase() === 'video' ? 'video' : 'gallery';
    const slug = char.name.replace(/[^a-zA-Z0-9._-]+/g, '_') || char.id;
    const dir = path.join(ASSETS_DIR, 'galleries', slug);
    fs.mkdirSync(dir, { recursive: true });
    const fname = `media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
    fs.writeFileSync(path.join(dir, fname), Buffer.from(m[3], 'base64'));
    filePath = `galleries/${slug}/${fname}`;
  } else {
    return c.json({ error: 'Provide an http(s) url or uploaded file' }, 400);
  }

  const asset = await prisma.mediaAsset.upsert({
    where: { filePath },
    create: { characterId: char.id, filePath, mimeType, kind },
    update: { characterId: char.id, mimeType, kind },
  });
  return c.json(asset, 201);
});

profileRoutes.delete('/media/:id', async (c) => {
  await prisma.mediaAsset.delete({ where: { id: c.req.param('id') } });
  return c.json({ ok: true });
});
