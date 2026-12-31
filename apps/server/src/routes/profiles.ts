import { Hono } from 'hono';
import { prisma } from '../db/client';
import { listSecretStatuses, setSecret } from '../services/secrets';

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
  return c.json({ profiles, presets, personas, config: configMap, secrets: listSecretStatuses() });
});

profileRoutes.post('/profiles', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = String(body?.name ?? '').trim();
  if (!name) return c.json({ error: 'name is required' }, 400);
  const defaultPreset = await prisma.preset.findFirst();
  const profile = await prisma.modelProfile.create({
    data: {
      name,
      providerType: String(body?.providerType ?? 'openai_compat'),
      baseUrl: String(body?.baseUrl ?? ''),
      modelId: String(body?.modelId ?? ''),
      colabModelKey: body?.colabModelKey ? String(body.colabModelKey) : null,
      secretKeyName: String(body?.secretKeyName ?? `API_KEY_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`),
      modelSpell: String(body?.modelSpell ?? ''),
      presetId: body?.presetId || defaultPreset?.id || null,
    },
    include: { preset: true },
  });
  if (typeof body?.apiKey === 'string' && body.apiKey.trim()) {
    setSecret(profile.secretKeyName, body.apiKey.trim());
  }
  return c.json(profile, 201);
});

profileRoutes.patch('/profiles/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const updated = await prisma.modelProfile.update({
    where: { id },
    data: {
      ...(typeof body?.name === 'string' ? { name: body.name.trim() } : {}),
      ...(typeof body?.baseUrl === 'string' ? { baseUrl: body.baseUrl.trim() } : {}),
      ...(typeof body?.modelId === 'string' ? { modelId: body.modelId.trim() } : {}),
      ...(typeof body?.modelSpell === 'string' ? { modelSpell: body.modelSpell } : {}),
      ...(typeof body?.providerType === 'string' ? { providerType: body.providerType } : {}),
      ...(body?.colabModelKey !== undefined ? { colabModelKey: body.colabModelKey || null } : {}),
    },
    include: { preset: true },
  });
  if (typeof body?.apiKey === 'string' && body.apiKey.trim() && updated.secretKeyName) {
    setSecret(updated.secretKeyName, body.apiKey.trim());
  }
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
