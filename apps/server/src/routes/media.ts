import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { ASSETS_DIR, prisma } from '../db/client';
import { inspectGradioEndpoints, runGradioGenerate } from '../services/gradioClient';
import { getSecret } from '../services/secrets';
import { getGatewayTarget } from './gpu';

export const mediaRoutes = new Hono();

mediaRoutes.get('/media', async (c) => {
  const characterId = c.req.query('characterId')?.trim();
  const assets = await prisma.mediaAsset.findMany({
    where: characterId ? { characterId } : undefined,
    orderBy: { createdAt: 'desc' },
    include: { character: { select: { id: true, name: true } } },
    take: 250,
  });
  return c.json(assets);
});

async function resolveMediaEndpoint(requested: string | undefined): Promise<{ url: string; apiKey: string } | null> {
  if (requested === 'colab') {
    const gw = await getGatewayTarget();
    if (gw) return gw;
  }
  if (requested && /^https?:\/\//i.test(requested)) {
    const key = requested.includes('huggingface') || requested.includes('hf.space')
      ? (getSecret('api_key_sd_huggingface') || getSecret('api_key_huggingface'))
      : (getSecret('GATEWAY_API_KEY') || getSecret('api_key_sd_custom') || getSecret('api_key_custom'));
    return { url: requested, apiKey: key };
  }
  const cfg = await prisma.appConfig.findUnique({ where: { key: 'media_endpoint_url' } });
  let url = '';
  if (cfg) {
    try {
      url = String(JSON.parse(cfg.valueJson)?.url ?? '').trim();
    } catch {}
  }
  if (!url) {
    const gw = await getGatewayTarget();
    if (gw) return gw;
    return null;
  }
  const apiKey =
    url.includes('huggingface') || url.includes('hf.space')
      ? (getSecret('api_key_sd_huggingface') || getSecret('api_key_huggingface'))
      : (getSecret('IMAGE_API_KEY') || getSecret('api_key_sd_custom') || getSecret('GATEWAY_API_KEY') || getSecret('api_key_custom'));
  return { url, apiKey };
}

mediaRoutes.get('/media/inspect', async (c) => {
  const endpointUrl = c.req.query('endpointUrl')?.trim() || undefined;
  const target = await resolveMediaEndpoint(endpointUrl);
  if (!target) {
    return c.json({ ok: false, error: 'No endpoint configured' }, 400);
  }
  try {
    const info = await inspectGradioEndpoints(target.url, target.apiKey, c.req.raw.signal);
    return c.json({ ok: true, ...info });
  } catch (err: any) {
    return c.json({ ok: false, error: err?.message ?? 'Could not inspect endpoint' }, 502);
  }
});

mediaRoutes.post('/media/generate', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const prompt = String(body?.prompt ?? '').trim();
  if (!prompt) return c.json({ error: 'Prompt is required.' }, 400);

  const target = await resolveMediaEndpoint(typeof body?.endpointUrl === 'string' ? body.endpointUrl : undefined);
  if (!target) {
    return c.json({ error: 'No image/video endpoint configured in Profiles → Connections.' }, 400);
  }

  const characterId = body?.characterId ? String(body.characterId) : null;
  const char = characterId ? await prisma.character.findUnique({ where: { id: characterId } }) : null;

  // Resolve ordered reference image paths from asset IDs and/or explicit relative paths
  const refAssetIds: string[] = Array.isArray(body?.refAssetIds) ? body.refAssetIds.map(String) : [];
  const refPaths: string[] = Array.isArray(body?.refPaths) ? body.refPaths.map(String) : [];
  const resolvedLocalRefs: string[] = [];

  if (refAssetIds.length > 0) {
    const rows = await prisma.mediaAsset.findMany({ where: { id: { in: refAssetIds } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of refAssetIds) {
      const row = byId.get(id);
      if (!row || row.filePath.startsWith('http')) continue;
      const abs = path.resolve(ASSETS_DIR, row.filePath);
      if (abs.startsWith(path.resolve(ASSETS_DIR)) && fs.existsSync(abs)) {
        resolvedLocalRefs.push(abs);
      }
    }
  }
  for (const rel of refPaths) {
    if (!rel || rel.startsWith('http')) continue;
    const abs = path.resolve(ASSETS_DIR, rel);
    if (abs.startsWith(path.resolve(ASSETS_DIR)) && fs.existsSync(abs) && !resolvedLocalRefs.includes(abs)) {
      resolvedLocalRefs.push(abs);
    }
  }

  try {
    const result = await runGradioGenerate({
      spaceUrl: target.url,
      apiKey: target.apiKey,
      endpoint: typeof body?.apiName === 'string' && body.apiName.trim() ? body.apiName.trim() : undefined,
      prompt,
      negativePrompt: typeof body?.negativePrompt === 'string' ? body.negativePrompt : '',
      width: Number(body?.width) || (body?.kind === 'sheet' ? 1248 : 1024),
      height: Number(body?.height) || (body?.kind === 'sheet' ? 832 : 1024),
      steps: Number(body?.steps) || 8,
      seed: Number.isFinite(Number(body?.seed)) ? Number(body.seed) : -1,
      refFilePaths: resolvedLocalRefs,
      signal: c.req.raw.signal,
    });

    const slug = (char?.name || 'general').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'general';
    const outDir = path.join(ASSETS_DIR, 'generated', slug);
    fs.mkdirSync(outDir, { recursive: true });
    const fname = `${result.kind === 'video' ? 'vid' : body?.kind === 'sheet' ? 'sheet' : 'img'}_${Date.now()}.${result.ext}`;
    fs.writeFileSync(path.join(outDir, fname), result.bytes);
    const relPath = `generated/${slug}/${fname}`;

    const kind = result.kind === 'video' ? 'video' : body?.kind === 'sheet' ? 'sheet' : 'scene';
    const asset = await prisma.mediaAsset.create({
      data: {
        characterId,
        filePath: relPath,
        mimeType: result.mimeType,
        kind,
        prompt,
        refAssetIdsJson: JSON.stringify(refAssetIds),
      },
      include: { character: { select: { id: true, name: true } } },
    });

    // Optionally insert generated media into chat
    let message = null;
    if (body?.attachToChatId) {
      const chatId = String(body.attachToChatId);
      const lastMsg = await prisma.message.findFirst({
        where: { chatId },
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      message = await prisma.message.create({
        data: {
          chatId,
          role: 'assistant',
          speakerId: characterId,
          speakerName: char?.name ?? 'Scene',
          activeSwipeIdx: 0,
          sortOrder: (lastMsg?.sortOrder ?? -1) + 1,
          swipes: {
            create: [
              {
                swipeIdx: 0,
                content: '',
                modelName: kind === 'video' ? 'video-gen' : 'image-gen',
                mediaPathsJson: JSON.stringify([relPath]),
              },
            ],
          },
        },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      });
      await prisma.chat.update({ where: { id: chatId }, data: { updatedAt: new Date() } });
    }

    return c.json({ ok: true, asset, message, usedEndpoint: result.usedEndpoint }, 201);
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Generation failed' }, 502);
  }
});

// Ask active LLM to draft a concise visual scene prompt from recent chat turns
mediaRoutes.post('/media/draft-prompt', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const chatId = String(body?.chatId ?? '').trim();
  const hint = String(body?.hint ?? '').trim();
  if (!chatId) return c.json({ error: 'chatId is required' }, 400);

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: {
      members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
      messages: {
        orderBy: { sortOrder: 'desc' },
        take: 6,
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      },
    },
  });
  if (!chat) return c.json({ error: 'Chat not found' }, 404);

  const char = chat.members[0]?.character;
  const recentText = [...chat.messages]
    .reverse()
    .map((m) => `${m.speakerName || m.role}: ${(m.swipes[m.activeSwipeIdx]?.content ?? '').slice(0, 600)}`)
    .join('\n\n');

  const fallbackPrompt = [
    char?.name ? `${char.name}` : 'Character scene',
    hint || 'moody candid moment matching the current conversation',
    'natural lighting, detailed environment, authentic skin texture',
  ].join(', ');

  const profile = await prisma.modelProfile.findFirst({ where: { isActive: true } });
  if (!profile?.baseUrl) {
    return c.json({ prompt: fallbackPrompt, fallback: true });
  }

  const apiKey =
    (profile.secretKeyName ? getSecret(profile.secretKeyName) : '') ||
    getSecret('api_key_custom') ||
    getSecret('GATEWAY_API_KEY');
  const base = profile.baseUrl.replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 18000);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: profile.modelId || '',
        stream: false,
        temperature: 0.6,
        max_tokens: 220,
        messages: [
          {
            role: 'system',
            content:
              'Write a single concise image-generation prompt (under 90 words) describing the current scene from the roleplay. Focus on pose, expression, clothing, setting, lighting, and camera framing. Output ONLY the prompt text, no quotes or commentary.',
          },
          {
            role: 'user',
            content: `Character: ${char?.name ?? 'Unknown'}\nAppearance notes: ${(char?.description ?? '').slice(0, 700)}\n${hint ? `User focus: ${hint}\n` : ''}\nRecent chat:\n${recentText}`,
          },
        ],
      }),
      signal: ac.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return c.json({ prompt: fallbackPrompt, fallback: true });
    const data = (await res.json()) as any;
    const raw = String(data?.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    return c.json({ prompt: raw || fallbackPrompt, fallback: !raw });
  } catch {
    return c.json({ prompt: fallbackPrompt, fallback: true });
  }
});
