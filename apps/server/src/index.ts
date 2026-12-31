import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { setCookie } from 'hono/cookie';
import { ASSETS_DIR, prisma } from './db/client';
import { getLanPinHash, hashPin, lanPinMiddleware, setLanPin } from './middleware/lanPinAuth';
import { encodePngCard } from './services/pngCardCodec';
import { listSecretStatuses, setSecret } from './services/secrets';
import { importFromSillyTavern } from './services/stImporter';

const app = new Hono();

app.use('/api/*', cors());
app.use('/api/*', lanPinMiddleware);

// ── Health ──
app.get('/api/health', async (c) => {
  const [characters, chats, messages, lorebooks, mediaAssets, profiles] = await Promise.all([
    prisma.character.count(),
    prisma.chat.count(),
    prisma.message.count(),
    prisma.lorebook.count(),
    prisma.mediaAsset.count(),
    prisma.modelProfile.count(),
  ]);
  return c.json({
    ok: true,
    counts: { characters, chats, messages, lorebooks, mediaAssets, profiles },
  });
});

// ── LAN PIN Auth ──
app.get('/api/auth/status', async (c) => {
  const hash = await getLanPinHash();
  return c.json({ pinEnabled: Boolean(hash) });
});

app.post('/api/auth/unlock', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const pin = String(body?.pin ?? '').trim();
  const expected = await getLanPinHash();
  if (!expected || hashPin(pin) !== expected) {
    return c.json({ error: 'Invalid PIN' }, 401);
  }
  setCookie(c, 'st_lan_auth', expected, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return c.json({ ok: true });
});

app.post('/api/auth/pin', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  await setLanPin(typeof body?.pin === 'string' ? body.pin : null);
  return c.json({ ok: true, pinEnabled: Boolean(body?.pin?.trim()) });
});

// ── Characters & PNG Card Export ──
app.get('/api/characters', async (c) => {
  const q = c.req.query('q')?.trim().toLowerCase() ?? '';
  const list = await prisma.character.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { chatMembers: true, mediaAssets: true } } },
  });
  const filtered = q ? list.filter((ch) => ch.name.toLowerCase().includes(q)) : list;
  return c.json(filtered);
});

app.get('/api/characters/:id', async (c) => {
  const char = await prisma.character.findUnique({
    where: { id: c.req.param('id') },
    include: {
      mediaAssets: { orderBy: { createdAt: 'desc' } },
      lorebooks: { include: { lorebook: true } },
    },
  });
  if (!char) return c.json({ error: 'Character not found' }, 404);
  return c.json(char);
});

app.get('/api/characters/:id/export.png', async (c) => {
  const char = await prisma.character.findUnique({ where: { id: c.req.param('id') } });
  if (!char || !char.avatarPath) return c.json({ error: 'Character or avatar not found' }, 404);
  const absPath = path.join(ASSETS_DIR, char.avatarPath);
  if (!fs.existsSync(absPath)) return c.json({ error: 'Avatar file missing' }, 404);

  const outPng = encodePngCard(fs.readFileSync(absPath), {
    name: char.name,
    description: char.description,
    personality: char.personality,
    scenario: char.scenario,
    first_mes: char.firstMes,
    mes_example: char.mesExample,
    system_prompt: char.systemPrompt,
    creator_notes: char.creatorNotes,
    extra: JSON.parse(char.extraJson || '{}'),
  });

  const safeName = char.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
  return new Response(new Uint8Array(outPng), {
    headers: {
      'Content-Type': 'image/png',
      'Content-Disposition': `attachment; filename="${safeName}.png"`,
    },
  });
});

// ── Chats ──
app.get('/api/chats', async (c) => {
  const characterId = c.req.query('characterId');
  const chats = await prisma.chat.findMany({
    where: characterId ? { members: { some: { characterId } } } : undefined,
    orderBy: { updatedAt: 'desc' },
    include: {
      members: { include: { character: { select: { id: true, name: true, avatarPath: true } } } },
      _count: { select: { messages: true } },
    },
    take: 100,
  });
  return c.json(chats);
});

app.get('/api/chats/:id', async (c) => {
  const chat = await prisma.chat.findUnique({
    where: { id: c.req.param('id') },
    include: {
      members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
      messages: {
        orderBy: { sortOrder: 'asc' },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      },
    },
  });
  if (!chat) return c.json({ error: 'Chat not found' }, 404);
  return c.json(chat);
});

// ── Lorebooks, Profiles, Presets & Secrets ──
app.get('/api/lorebooks', async (c) => {
  const books = await prisma.lorebook.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { entries: true } } },
  });
  return c.json(books);
});

app.get('/api/profiles', async (c) => {
  const [profiles, presets, personas] = await Promise.all([
    prisma.modelProfile.findMany({ orderBy: { name: 'asc' }, include: { preset: true } }),
    prisma.preset.findMany({ orderBy: { name: 'asc' } }),
    prisma.persona.findMany({ orderBy: { name: 'asc' } }),
  ]);
  return c.json({ profiles, presets, personas, secrets: listSecretStatuses() });
});

app.post('/api/secrets', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = String(body?.key ?? '').trim();
  const value = String(body?.value ?? '');
  if (!key) return c.json({ error: 'key is required' }, 400);
  setSecret(key, value);
  return c.json({ ok: true, secrets: listSecretStatuses() });
});

// ── SillyTavern One-Click Import ──
app.post('/api/import/sillytavern', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const sourceDir = String(body?.sourceDir ?? 'C:/SillyTavern/data/default-user').trim();
  try {
    const stats = await importFromSillyTavern(sourceDir);
    return c.json({ ok: true, stats });
  } catch (err: any) {
    return c.json({ error: err?.message ?? 'Import failed' }, 400);
  }
});

// ── Static Assets (/assets/*) ──
app.get('/assets/*', (c) => {
  const rel = decodeURIComponent(c.req.path.replace(/^\/assets\//, ''));
  const abs = path.resolve(ASSETS_DIR, rel);
  if (!abs.startsWith(path.resolve(ASSETS_DIR)) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return c.text('Not found', 404);
  }
  return new Response(Bun.file(abs));
});

const port = Number(process.env.PORT ?? 3000);
console.log(`[SillierTavern] Server listening on http://0.0.0.0:${port}`);

export default {
  port,
  hostname: '0.0.0.0',
  fetch: app.fetch,
};
