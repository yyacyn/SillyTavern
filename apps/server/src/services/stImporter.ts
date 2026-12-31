import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_PROMPT_BLOCKS, type ImportStats } from '@silliertavern/shared';
import { ASSETS_DIR, prisma } from '../db/client';
import { decodePngCard } from './pngCardCodec';
import { importSillyTavernSecrets } from './secrets';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm']);

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    default:
      return 'image/png';
  }
}

function safeSlug(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'item';
}

function copyAsset(srcPath: string, relDest: string): string {
  const destAbs = path.join(ASSETS_DIR, relDest);
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  if (!fs.existsSync(destAbs)) {
    fs.copyFileSync(srcPath, destAbs);
  }
  return relDest.replace(/\\/g, '/');
}

function parseTimestamp(val: unknown): Date {
  if (typeof val === 'number' && Number.isFinite(val)) return new Date(val);
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

export async function importFromSillyTavern(sourceDir: string): Promise<ImportStats> {
  const stats: ImportStats = {
    characters: 0,
    chats: 0,
    messages: 0,
    swipes: 0,
    mediaAssets: 0,
    lorebooks: 0,
    loreEntries: 0,
    personas: 0,
    profiles: 0,
    presets: 0,
    warnings: [],
  };

  if (!fs.existsSync(sourceDir)) {
    throw new Error(`SillyTavern directory not found: ${sourceDir}`);
  }

  // ── 1. Characters (PNG V2/V3 cards + avatars) ──
  const charByStem = new Map<string, { id: string; name: string }>();
  const charByName = new Map<string, { id: string; name: string }>();
  const charsDir = path.join(sourceDir, 'characters');
  if (fs.existsSync(charsDir)) {
    const files = fs.readdirSync(charsDir).filter((f) => f.toLowerCase().endsWith('.png'));
    for (const file of files) {
      const fullPath = path.join(charsDir, file);
      const stem = path.basename(file, path.extname(file));
      try {
        const buf = fs.readFileSync(fullPath);
        const fileMtime = fs.statSync(fullPath).mtime;
        const card = decodePngCard(buf);
        const name = card?.name || stem;
        const avatarRel = copyAsset(fullPath, path.join('avatars', `${safeSlug(stem)}.png`));

        const rec = await prisma.character.upsert({
          where: { sourceFile: file },
          create: {
            sourceFile: file,
            name,
            avatarPath: avatarRel,
            description: card?.description ?? '',
            personality: card?.personality ?? '',
            scenario: card?.scenario ?? '',
            firstMes: card?.first_mes ?? '',
            mesExample: card?.mes_example ?? '',
            systemPrompt: card?.system_prompt ?? '',
            creatorNotes: card?.creator_notes ?? '',
            extraJson: JSON.stringify(card?.extra ?? {}),
            createdAt: fileMtime,
          },
          update: {
            name,
            avatarPath: avatarRel,
            description: card?.description ?? '',
            personality: card?.personality ?? '',
            scenario: card?.scenario ?? '',
            firstMes: card?.first_mes ?? '',
            mesExample: card?.mes_example ?? '',
            systemPrompt: card?.system_prompt ?? '',
            creatorNotes: card?.creator_notes ?? '',
            extraJson: JSON.stringify(card?.extra ?? {}),
            createdAt: fileMtime,
          },
        });

        charByStem.set(stem.toLowerCase(), { id: rec.id, name: rec.name });
        charByName.set(rec.name.toLowerCase(), { id: rec.id, name: rec.name });
        stats.characters++;
      } catch (err: any) {
        stats.warnings.push(`Character ${file}: ${err?.message ?? err}`);
      }
    }
  }

  // ── 2. Character Galleries (user/images/<char>/*) ──
  const userImagesDir = path.join(sourceDir, 'user', 'images');
  if (fs.existsSync(userImagesDir)) {
    for (const folder of fs.readdirSync(userImagesDir)) {
      const folderPath = path.join(userImagesDir, folder);
      if (!fs.statSync(folderPath).isDirectory()) continue;
      const matchedChar = charByStem.get(folder.toLowerCase()) ?? charByName.get(folder.toLowerCase());

      for (const file of fs.readdirSync(folderPath)) {
        const ext = path.extname(file).toLowerCase();
        if (!IMAGE_EXTS.has(ext)) continue;
        const srcAbs = path.join(folderPath, file);
        if (!fs.statSync(srcAbs).isFile()) continue;

        const relDest = path.join('galleries', safeSlug(folder), file);
        const copiedRel = copyAsset(srcAbs, relDest);
        const kind = ext === '.mp4' || ext === '.webm' ? 'video' : 'gallery';

        await prisma.mediaAsset.upsert({
          where: { filePath: copiedRel },
          create: {
            characterId: matchedChar?.id ?? null,
            filePath: copiedRel,
            mimeType: mimeForExt(ext),
            kind,
          },
          update: {
            characterId: matchedChar?.id ?? null,
            mimeType: mimeForExt(ext),
            kind,
          },
        });
        stats.mediaAssets++;
      }
    }
  }

  // ── 3. Lorebooks (worlds/*.json) ──
  const worldsDir = path.join(sourceDir, 'worlds');
  if (fs.existsSync(worldsDir)) {
    const worldFiles = fs.readdirSync(worldsDir).filter((f) => f.toLowerCase().endsWith('.json'));
    for (const file of worldFiles) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(worldsDir, file), 'utf8'));
        const name = path.basename(file, '.json');
        const entriesObj = raw?.entries && typeof raw.entries === 'object' ? Object.values(raw.entries) : [];

        const book = await prisma.lorebook.upsert({
          where: { sourceFile: file },
          create: { sourceFile: file, name },
          update: { name },
        });
        stats.lorebooks++;

        // Auto-link any character whose card declares extensions.world === book.name
        const allChars = await prisma.character.findMany({ select: { id: true, name: true, extraJson: true } });
        const bookLow = name.trim().toLowerCase();
        for (const ch of allChars) {
          let world = '';
          try {
            const ex = JSON.parse(ch.extraJson || '{}');
            world = String(ex?.extensions?.world ?? ex?.world ?? '').trim().toLowerCase();
          } catch {}
          if (world && world === bookLow) {
            await prisma.characterLorebook.upsert({
              where: { characterId_lorebookId: { characterId: ch.id, lorebookId: book.id } },
              create: { characterId: ch.id, lorebookId: book.id },
              update: {},
            });
          }
        }

        await prisma.loreEntry.deleteMany({ where: { lorebookId: book.id } });
        for (const e of entriesObj as any[]) {
          const keys = Array.isArray(e?.key) ? e.key.map(String) : [];
          await prisma.loreEntry.create({
            data: {
              lorebookId: book.id,
              title: String(e?.comment ?? keys[0] ?? 'Entry'),
              keysJson: JSON.stringify(keys),
              isRegex: Boolean(e?.use_regex),
              content: String(e?.content ?? ''),
              position: e?.position === 4 ? 'depth' : e?.position === 1 ? 'after_char' : 'before_char',
              depth: Number.isFinite(Number(e?.depth)) ? Number(e.depth) : 4,
              enabled: !e?.disable,
              priority: Number.isFinite(Number(e?.order)) ? Number(e.order) : 100,
            },
          });
          stats.loreEntries++;
        }
      } catch (err: any) {
        stats.warnings.push(`Lorebook ${file}: ${err?.message ?? err}`);
      }
    }
  }

  // ── 4. Chats (chats/<char>/*.jsonl) — preserves swipes, swipe_info, extra.model & reasoning ──
  const chatsDir = path.join(sourceDir, 'chats');
  if (fs.existsSync(chatsDir)) {
    for (const folder of fs.readdirSync(chatsDir)) {
      const folderPath = path.join(chatsDir, folder);
      if (!fs.statSync(folderPath).isDirectory()) continue;
      const matchedChar = charByStem.get(folder.toLowerCase()) ?? charByName.get(folder.toLowerCase());

      const jsonlFiles = fs.readdirSync(folderPath).filter((f) => f.toLowerCase().endsWith('.jsonl'));
      for (const file of jsonlFiles) {
        const sourceKey = `${folder}/${file}`;
        const existing = await prisma.chat.findUnique({ where: { sourceFile: sourceKey } });
        if (existing) continue; // idempotent: skip already-imported chat

        try {
          const lines = fs
            .readFileSync(path.join(folderPath, file), 'utf8')
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (lines.length === 0) continue;

          const parsedLines: any[] = [];
          for (const line of lines) {
            try {
              parsedLines.push(JSON.parse(line));
            } catch {
              // skip malformed line
            }
          }
          if (parsedLines.length === 0) continue;

          // First line in ST JSONL is chat metadata header (contains chat_metadata or user_name without mes)
          const firstIsHeader = parsedLines[0]?.mes === undefined;
          const msgLines = firstIsHeader ? parsedLines.slice(1) : parsedLines;
          const title = path.basename(file, '.jsonl');

          const chat = await prisma.chat.create({
            data: {
              sourceFile: sourceKey,
              title,
              isGroup: false,
              ...(matchedChar
                ? {
                    members: {
                      create: [{ characterId: matchedChar.id, sortOrder: 0 }],
                    },
                  }
                : {}),
            },
          });
          stats.chats++;

          for (let idx = 0; idx < msgLines.length; idx++) {
            const m = msgLines[idx];
            const role = m.is_system ? 'system' : m.is_user ? 'user' : 'assistant';
            const rawSwipes: string[] = Array.isArray(m.swipes) && m.swipes.length > 0
              ? m.swipes.map((s: any) => String(s ?? ''))
              : [String(m.mes ?? '')];
            const swipeInfo: any[] = Array.isArray(m.swipe_info) ? m.swipe_info : [];
            const activeIdx =
              typeof m.swipe_id === 'number' && m.swipe_id >= 0 && m.swipe_id < rawSwipes.length
                ? m.swipe_id
                : 0;

            const createdMsg = await prisma.message.create({
              data: {
                chatId: chat.id,
                role,
                speakerId: role === 'assistant' ? (matchedChar?.id ?? null) : null,
                speakerName: String(m.name ?? (role === 'user' ? 'You' : matchedChar?.name ?? 'Assistant')),
                activeSwipeIdx: activeIdx,
                sortOrder: idx,
                createdAt: parseTimestamp(m.send_date),
              },
            });
            stats.messages++;

            await prisma.swipe.createMany({
              data: rawSwipes.map((content, sIdx) => {
                const info = swipeInfo[sIdx] ?? {};
                const extra = info?.extra ?? (sIdx === activeIdx ? m.extra : {}) ?? {};
                const modelName =
                  typeof extra?.model === 'string' && extra.model.trim()
                    ? extra.model.trim()
                    : typeof m?.extra?.model === 'string' && sIdx === activeIdx
                      ? m.extra.model.trim()
                      : null;
                const reasoning =
                  typeof extra?.reasoning === 'string' && extra.reasoning.trim()
                    ? extra.reasoning
                    : null;
                const mediaPaths: string[] = [];
                if (typeof extra?.image === 'string' && extra.image.trim()) {
                  mediaPaths.push(extra.image.trim());
                }
                return {
                  messageId: createdMsg.id,
                  swipeIdx: sIdx,
                  content,
                  reasoning,
                  modelName,
                  mediaPathsJson: JSON.stringify(mediaPaths),
                  createdAt: parseTimestamp(info?.send_date ?? m.send_date),
                };
              }),
            });
            stats.swipes += rawSwipes.length;
          }
        } catch (err: any) {
          stats.warnings.push(`Chat ${sourceKey}: ${err?.message ?? err}`);
        }
      }
    }
  }

  // ── 5. Personas, Presets, Profiles & Settings ──
  const settingsPath = path.join(sourceDir, 'settings.json');
  if (fs.existsSync(settingsPath)) {
    try {
      const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));

      // Personas
      const personasMap = settings?.power_user?.personas ?? {};
      const personaDescs = settings?.power_user?.persona_descriptions ?? {};
      const defaultPersonaKey = settings?.power_user?.default_persona ?? '';
      for (const [avatarKey, displayName] of Object.entries(personasMap)) {
        const name = String(displayName || avatarKey);
        const existing = await prisma.persona.findFirst({ where: { name } });
        if (!existing) {
          const desc = String(personaDescs?.[avatarKey]?.description ?? '');
          const srcAvatar = path.join(sourceDir, 'User Avatars', avatarKey);
          const avatarRel = fs.existsSync(srcAvatar)
            ? copyAsset(srcAvatar, path.join('personas', safeSlug(avatarKey)))
            : null;
          await prisma.persona.create({
            data: {
              name,
              description: desc,
              avatarPath: avatarRel,
              isDefault: avatarKey === defaultPersonaKey,
            },
          });
          stats.personas++;
        }
      }

      // Default Preset from oai_settings
      const oai = settings?.oai_settings ?? {};
      const defaultPreset = await prisma.preset.upsert({
        where: { name: 'Default' },
        create: {
          name: 'Default',
          temperature: Number(oai.temp_openai ?? 0.85),
          topP: Number(oai.top_p_openai ?? 0.92),
          minP: Number(oai.min_p_openai ?? 0.05),
          repPen: Number(oai.rep_pen_openai ?? 1.08),
          maxTokens: Number(oai.openai_max_tokens ?? 1024),
          contextSize: Number(oai.openai_max_context ?? 16384),
          promptBlocksJson: JSON.stringify(DEFAULT_PROMPT_BLOCKS),
        },
        update: {},
      });
      stats.presets++;

      // Connection Profiles
      const profiles = settings?.extension_settings?.connectionManager?.profiles ?? [];
      const workersAccountId = String(oai.workers_ai_account_id ?? '').trim();
      for (const p of profiles) {
        const name = String(p?.name ?? '').trim();
        if (!name) continue;
        let baseUrl = String(p?.['api-url'] ?? '').trim();
        const providerType =
          p?.api === 'openrouter'
            ? 'openrouter'
            : p?.api === 'workers_ai'
              ? 'workers_ai'
              : baseUrl.includes('ngrok') || baseUrl.includes('trycloudflare')
                ? 'colab'
                : 'openai_compat';
        if (!baseUrl) {
          if (providerType === 'openrouter') baseUrl = 'https://openrouter.ai/api/v1';
          else if (providerType === 'workers_ai' && workersAccountId) {
            baseUrl = `https://api.cloudflare.com/client/v4/accounts/${workersAccountId}/ai/v1`;
          }
        }
        const secretSlot =
          providerType === 'openrouter'
            ? 'api_key_openrouter'
            : providerType === 'workers_ai'
              ? 'api_key_workers_ai'
              : 'api_key_custom';
        const secretId = String(p?.['secret-id'] ?? p?.secret_id ?? '').trim();
        const secretRef = secretId ? `${secretSlot}::${secretId}` : secretSlot;
        const note = String(p?.note ?? '').trim();
        await prisma.modelProfile.upsert({
          where: { name },
          create: {
            name,
            providerType,
            baseUrl,
            modelId: String(p?.model ?? ''),
            secretKeyName: secretRef,
            note,
            presetId: defaultPreset.id,
            isActive: name.toLowerCase() === 'colab',
          },
          update: {
            providerType,
            baseUrl,
            modelId: String(p?.model ?? ''),
            secretKeyName: secretRef,
            note,
          },
        });
        stats.profiles++;
      }

      // Save Colab Gateway URL & HF Space URL into AppConfig
      const customUrl = String(oai.custom_url ?? '').trim();
      const hfSpaceUrl = String(settings?.extension_settings?.sd?.hf_space_url ?? '').trim();
      if (customUrl) {
        const origin = customUrl.replace(/\/v1\/?$/, '');
        await prisma.appConfig.upsert({
          where: { key: 'colab_gateway_url' },
          create: { key: 'colab_gateway_url', valueJson: JSON.stringify({ url: origin }) },
          update: { valueJson: JSON.stringify({ url: origin }) },
        });
      }
      if (hfSpaceUrl) {
        await prisma.appConfig.upsert({
          where: { key: 'media_endpoint_url' },
          create: { key: 'media_endpoint_url', valueJson: JSON.stringify({ url: hfSpaceUrl }) },
          update: { valueJson: JSON.stringify({ url: hfSpaceUrl }) },
        });
      }
    } catch (err: any) {
      stats.warnings.push(`Settings: ${err?.message ?? err}`);
    }
  }

  // Copy all multi-key slots from SillyTavern's secrets.json (never logged)
  const stSecretsPath = path.join(sourceDir, 'secrets.json');
  try {
    importSillyTavernSecrets(stSecretsPath);
  } catch {
    // ignore unreadable secrets
  }

  return stats;
}
