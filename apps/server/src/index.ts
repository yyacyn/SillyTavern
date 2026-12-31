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
import { chatRoutes } from './routes/chat';
import { profileRoutes } from './routes/profiles';
import { gpuRoutes } from './routes/gpu';
import { mediaRoutes } from './routes/media';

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
    include: {
      _count: { select: { chatMembers: true, mediaAssets: true } },
      chatMembers: {
        select: { chat: { select: { updatedAt: true } } },
        orderBy: { chat: { updatedAt: 'desc' } },
        take: 1,
      },
    },
  });
  const mapped = list.map(({ chatMembers, ...ch }) => ({
    ...ch,
    lastChatAt: chatMembers[0]?.chat?.updatedAt?.toISOString() ?? null,
  }));
  const filtered = q ? mapped.filter((ch) => ch.name.toLowerCase().includes(q)) : mapped;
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

app.patch('/api/characters/:id', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const updated = await prisma.character.update({
    where: { id: c.req.param('id') },
    data: {
      ...(typeof body?.name === 'string' ? { name: body.name.trim() } : {}),
      ...(typeof body?.description === 'string' ? { description: body.description } : {}),
      ...(typeof body?.personality === 'string' ? { personality: body.personality } : {}),
      ...(typeof body?.scenario === 'string' ? { scenario: body.scenario } : {}),
      ...(typeof body?.firstMes === 'string' ? { firstMes: body.firstMes } : {}),
      ...(typeof body?.mesExample === 'string' ? { mesExample: body.mesExample } : {}),
      ...(typeof body?.systemPrompt === 'string' ? { systemPrompt: body.systemPrompt } : {}),
      ...(typeof body?.creatorNotes === 'string' ? { creatorNotes: body.creatorNotes } : {}),
      ...(typeof body?.extraJson === 'string' ? { extraJson: body.extraJson } : {}),
    },
  });
  return c.json(updated);
});

app.delete('/api/characters/:id', async (c) => {
  const id = c.req.param('id');
  const memberChats = await prisma.chatMember.findMany({
    where: { characterId: id },
    select: { chatId: true },
  });
  await prisma.character.delete({ where: { id } });
  // Clean up 1:1 chats left with zero members
  for (const { chatId } of memberChats) {
    const remaining = await prisma.chatMember.count({ where: { chatId } });
    if (remaining === 0) {
      await prisma.chat.deleteMany({ where: { id: chatId, isGroup: false } });
    }
  }
  return c.json({ ok: true });
});

app.post('/api/characters/:id/lorebooks', async (c) => {
  const characterId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const lorebookId = String(body?.lorebookId ?? '').trim();
  if (!lorebookId) return c.json({ error: 'lorebookId required' }, 400);
  await prisma.characterLorebook.upsert({
    where: { characterId_lorebookId: { characterId, lorebookId } },
    create: { characterId, lorebookId },
    update: {},
  });
  return c.json({ ok: true });
});

app.delete('/api/characters/:id/lorebooks/:lorebookId', async (c) => {
  await prisma.characterLorebook.deleteMany({
    where: { characterId: c.req.param('id'), lorebookId: c.req.param('lorebookId') },
  });
  return c.json({ ok: true });
});

app.post('/api/characters/:id/lorebooks/autolink', async (c) => {
  const characterId = c.req.param('id');
  const char = await prisma.character.findUnique({ where: { id: characterId } });
  if (!char) return c.json({ error: 'Character not found' }, 404);
  const books = await prisma.lorebook.findMany();
  let declaredWorld = '';
  try {
    const ex = JSON.parse(char.extraJson || '{}');
    declaredWorld = String(ex?.extensions?.world ?? ex?.world ?? '').trim().toLowerCase();
  } catch {}
  const charNameLow = char.name.trim().toLowerCase();
  const matched = books.filter((b) => {
    const bn = b.name.trim().toLowerCase();
    return (declaredWorld && bn === declaredWorld) || bn === charNameLow || (charNameLow.length >= 4 && bn.includes(charNameLow));
  });
  for (const b of matched) {
    await prisma.characterLorebook.upsert({
      where: { characterId_lorebookId: { characterId, lorebookId: b.id } },
      create: { characterId, lorebookId: b.id },
      update: {},
    });
  }
  return c.json({ ok: true, linked: matched.map((b) => b.name) });
});

app.patch('/api/lorebooks/:id', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const updated = await prisma.lorebook.update({
    where: { id: c.req.param('id') },
    data: { ...(typeof body?.isGlobal === 'boolean' ? { isGlobal: body.isGlobal } : {}) },
  });
  return c.json(updated);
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

// ── Mounted Route Modules (Chats, Groups, Streaming, Profiles, Presets, GPU) ──
app.route('/api', chatRoutes);
app.route('/api', profileRoutes);
app.route('/api', gpuRoutes);
app.route('/api', mediaRoutes);

// ── Lorebooks & Secrets ──
app.get('/api/lorebooks', async (c) => {
  const books = await prisma.lorebook.findMany({
    orderBy: { name: 'asc' },
    include: {
      entries: { orderBy: { priority: 'asc' } },
      _count: { select: { entries: true } },
    },
  });
  return c.json(books);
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

// ── Static Assets (/assets/* — checks Vite dist/assets first, then user data/assets) ──
const WEB_DIST_DIR = path.resolve(import.meta.dir, '../../web/dist');

app.get('/assets/*', (c) => {
  const rel = decodeURIComponent(c.req.path.replace(/^\/assets\//, ''));

  const distAbs = path.resolve(WEB_DIST_DIR, 'assets', rel);
  if (distAbs.startsWith(path.resolve(WEB_DIST_DIR, 'assets')) && fs.existsSync(distAbs) && fs.statSync(distAbs).isFile()) {
    return new Response(Bun.file(distAbs));
  }

  const userAbs = path.resolve(ASSETS_DIR, rel);
  if (userAbs.startsWith(path.resolve(ASSETS_DIR)) && fs.existsSync(userAbs) && fs.statSync(userAbs).isFile()) {
    return new Response(Bun.file(userAbs));
  }

  return c.text('Not found', 404);
});

// ── Built Svelte SPA fallback (when running compiled production build) ──
app.get('*', (c) => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found' }, 404);
  const rel = c.req.path === '/' ? 'index.html' : c.req.path.replace(/^\/+/, '');
  const candidate = path.resolve(WEB_DIST_DIR, rel);
  if (candidate.startsWith(WEB_DIST_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return new Response(Bun.file(candidate));
  }
  const indexHtml = path.join(WEB_DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    return new Response(Bun.file(indexHtml), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  return c.text('Web app not built yet. Run bun run dev:web or bun --filter @silliertavern/web build.', 404);
});

const port = Number(process.env.PORT ?? 3000);
console.log(`[SillierTavern] Server listening on http://127.0.0.1:${port}`);

process.on('SIGINT', () => {
  console.log('\n[SillierTavern] Shutting down...');
  process.exit(0);
});
process.on('SIGTERM', () => process.exit(0));

export default {
  port,
  hostname: '0.0.0.0',
  fetch: app.fetch,
};
