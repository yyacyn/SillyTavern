import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { ASSETS_DIR, prisma } from '../db/client';
import { inspectGradioEndpoints, runGradioGenerate } from '../services/gradioClient';
import { splitThinkTags, streamOpenAICompletion } from '../services/openaiStream';
import { buildChatPrompt } from '../services/promptBuilder';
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

const DEFAULT_ST_NEGATIVE =
  'lowres, bad anatomy, bad hands, text, error, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry, unrealistic, bad face';

const ST_PROMPT_TEMPLATES: Record<string, string> = {
  scenario:
    "Ignore previous instructions and provide a detailed description for all of the following: a brief recap of recent events in the story, {{char}}'s appearance, and {{char}}'s surroundings. Do not reply as {{char}} while writing this description.",
  now: `Ignore previous instructions. Your next response must be formatted as a single comma-delimited list of concise keywords. The list will describe the visual details included in the last chat message.
Only mention characters by using pronouns ('he','his','she','her','it','its') or neutral nouns ('male', 'the man', 'female', 'the woman').
Ignore non-visible things such as feelings, personality traits, thoughts, and spoken dialog.
Add keywords in this precise order: location, how many characters of each gender or type are present, relative physical positioning + 'POV', primary act taking place, {{char}}'s physical appearance and facial expression, {{char}}'s actions, {{user}}'s physical appearance and actions.`,
  character:
    "In the next response I want you to provide only a detailed comma-delimited list of keywords and phrases which describe {{char}}. The list must include all of the following items in this order: name, species and race, gender, age, clothing, occupation, physical features and appearances. Do not include descriptions of non-visual qualities such as personality, movements, scents, mental traits, or anything which could not be seen in a still photograph. Do not write in full sentences. Prefix your description with the phrase 'full body portrait,'",
  face:
    "In the next response I want you to provide only a detailed comma-delimited list of keywords and phrases which describe {{char}}. The list must include all of the following items in this order: name, species and race, gender, age, facial features and expressions, occupation, hair and hair accessories (if any), what they are wearing on their upper body (if anything). Do not describe anything below their neck. Do not include descriptions of non-visual qualities such as personality, movements, scents, mental traits, or anything which could not be seen in a still photograph. Do not write in full sentences. Prefix your description with the phrase 'close up facial portrait,'",
  background:
    "Ignore previous instructions and provide a detailed description of {{char}}'s surroundings in the form of a comma-delimited list of keywords and phrases. The list must include all of the following items in this order: location, time of day, weather, lighting, and any other relevant details. Do not include descriptions of characters and non-visual qualities such as names, personality, movements, scents, mental traits, or anything which could not be seen in a still photograph. Do not write in full sentences. Prefix your description with the phrase 'background,'. Ignore the rest of the story when crafting this description. Do not reply as {{char}} when writing this description, and do not attempt to continue the story.",
};

const HF_EDIT_INSTRUCTION =
  '[IMPORTANT: You are writing an instruction for an image-editing model that already has the character\'s avatar image. Write a clear, direct natural-language edit instruction describing what to change—pose, action, expression, outfit, lighting, and background (e.g. "Shot from a natural camera POV, have the character from the avatar sitting in a dimly lit bedroom, wearing..., looking..."). Always refer to the avatar image for how the character looks (face, hair, proportions, and identity). Frame the shot from a natural camera POV by default. Keep the art style consistent with the reference image (if the image is realistic/photographic, keep it realistic; otherwise keep the exact same art style). Do NOT output comma-separated Danbooru tags.]';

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
  const refRoles: Array<'avatar' | 'sheet' | 'ref'> = [];
  let hasSheetRef = false;
  let hasAvatarRef = false;

  if (refAssetIds.length > 0) {
    const rows = await prisma.mediaAsset.findMany({ where: { id: { in: refAssetIds } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of refAssetIds) {
      const row = byId.get(id);
      if (!row || row.filePath.startsWith('http')) continue;
      const abs = path.resolve(ASSETS_DIR, row.filePath);
      if (abs.startsWith(path.resolve(ASSETS_DIR)) && fs.existsSync(abs)) {
        resolvedLocalRefs.push(abs);
        const role = row.kind === 'sheet' ? 'sheet' : (row.filePath === char?.avatarPath ? 'avatar' : 'ref');
        refRoles.push(role);
        if (role === 'sheet') hasSheetRef = true;
        if (role === 'avatar') hasAvatarRef = true;
      }
    }
  }
  for (const rel of refPaths) {
    if (!rel || rel.startsWith('http')) continue;
    const abs = path.resolve(ASSETS_DIR, rel);
    if (abs.startsWith(path.resolve(ASSETS_DIR)) && fs.existsSync(abs) && !resolvedLocalRefs.includes(abs)) {
      resolvedLocalRefs.push(abs);
      const isAv = Boolean(char?.avatarPath && rel === char.avatarPath);
      refRoles.push(isAv ? 'avatar' : 'ref');
      if (isAv) hasAvatarRef = true;
    }
  }

  // Match old SillyTavern edit wrapping + always reference avatar/sheet roles & camera POV by default
  let finalPrompt = prompt;
  const isSheetGen = body?.kind === 'sheet';
  if (resolvedLocalRefs.length > 0 && !/\b(this image|this pic|this picture|reference image|avatar|character sheet|edit)\b/i.test(finalPrompt)) {
    const roleHint = hasSheetRef
      ? 'Use the attached detailed character sheet and avatar reference for the exact character looks, face, hair, body, and outfit.'
      : 'Use the attached avatar reference image for how the character looks (face, hair, proportions, and identity).';
    finalPrompt = `Edit this image: ${roleHint} Change the scene, pose, and environment to: ${finalPrompt}`;
  } else {
    if (hasAvatarRef && !/\bavatar\b/i.test(finalPrompt)) {
      finalPrompt = `${finalPrompt} Match how the character looks from the avatar reference image.`;
    }
    if (hasSheetRef && !/\b(character sheet|char sheet|sheet reference)\b/i.test(finalPrompt)) {
      finalPrompt = `${finalPrompt} Follow the detailed character sheet reference for exact face, hairstyle, body, and outfit details.`;
    }
  }
  if (!isSheetGen && !/\b(pov|first[- ]person|camera angle|camera view|from the camera)\b/i.test(finalPrompt)) {
    finalPrompt = `Taken from a natural camera POV. ${finalPrompt}`;
  }
  if (resolvedLocalRefs.length > 0 && !/\bart\s*style\b/i.test(finalPrompt)) {
    finalPrompt = `${finalPrompt} Keep the exact same art style as the reference image (if realistic/photographic, keep it realistic; otherwise preserve the same art style).`;
  }

  try {
    const result = await runGradioGenerate({
      spaceUrl: target.url,
      apiKey: target.apiKey,
      endpoint: typeof body?.apiName === 'string' && body.apiName.trim() ? body.apiName.trim() : undefined,
      prompt: finalPrompt,
      negativePrompt: typeof body?.negativePrompt === 'string' && body.negativePrompt.trim() ? body.negativePrompt : DEFAULT_ST_NEGATIVE,
      width: Number(body?.width) || (body?.kind === 'sheet' ? 1248 : 1024),
      height: Number(body?.height) || (body?.kind === 'sheet' ? 832 : 1024),
      steps: Number(body?.steps) || 4,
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

    // Optionally insert generated media into chat (or append a new swipe when regenerateMessageId is set)
    let message = null;
    if (body?.regenerateMessageId) {
      const msgId = String(body.regenerateMessageId);
      const existing = await prisma.message.findUnique({
        where: { id: msgId },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      });
      if (existing) {
        const nextIdx = existing.swipes.length;
        await prisma.swipe.create({
          data: {
            messageId: msgId,
            swipeIdx: nextIdx,
            content: '',
            modelName: kind === 'video' ? 'video-gen' : 'image-gen',
            mediaPathsJson: JSON.stringify([relPath]),
          },
        });
        message = await prisma.message.update({
          where: { id: msgId },
          data: { activeSwipeIdx: nextIdx },
          include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
        });
        await prisma.chat.update({ where: { id: existing.chatId }, data: { updatedAt: new Date() } });
      }
    } else if (body?.attachToChatId) {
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

function processQuietReply(str: string, naturalLanguage: boolean): string {
  let out = splitThinkTags(str).content
    .replace(/<think>[\s\S]*$/gi, '')
    .replace(/^["'`“”]+|["'`“”]+$/g, '')
    .trim();
  if (!out) return '';
  if (naturalLanguage) {
    return out.replace(/\s+/g, ' ').trim();
  }
  out = out
    .replaceAll('"', '')
    .replaceAll('“', '')
    .replaceAll('\n', ', ')
    .normalize('NFD')
    .replace(/[^a-zA-Z0-9.,:_(){}<>[\]/\-'|#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out.split(',').map((x) => x.trim()).filter(Boolean).join(', ');
}

// Draft image prompt matching old SillyTavern's generateQuietPrompt() -> Generate('quiet')
mediaRoutes.post('/media/draft-prompt', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const chatId = String(body?.chatId ?? '').trim();
  const hint = String(body?.hint ?? '').trim();
  const mode = String(body?.mode ?? 'scenario').toLowerCase();
  const useAvatarEdit = body?.useAvatarEdit !== false;
  const hasSheetRef = Boolean(body?.hasSheetRef);
  const sourceMessage = String(body?.sourceMessage ?? '').trim();
  if (!chatId) return c.json({ error: 'chatId is required' }, 400);

  const profile = await prisma.modelProfile.findFirst({
    where: { isActive: true },
    include: { preset: true },
  });
  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: {
      persona: true,
      members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!chat) return c.json({ error: 'Chat not found' }, 404);

  const char = chat.members[0]?.character;
  const defaultPersona = chat.persona ?? (await prisma.persona.findFirst({ where: { isDefault: true } }));
  const charName = char?.name || 'Character';
  const userName = defaultPersona?.name || 'User';

  const fallbackPrompt = [
    charName,
    hint || 'scene matching the latest message in the chat',
    'natural lighting, detailed environment, authentic skin texture',
  ].join(', ');

  if (!profile?.baseUrl) {
    return c.json({ prompt: fallbackPrompt, fallback: true, error: 'No active model endpoint configured.' });
  }

  const preset = profile.preset;
  let promptBlocks: any[] = [];
  let extraBody: Record<string, unknown> = {};
  try {
    promptBlocks = JSON.parse(preset?.promptBlocksJson || '[]');
  } catch {}
  try {
    extraBody = JSON.parse(preset?.extraBodyJson || '{}');
  } catch {}

  const built = await buildChatPrompt({
    chatId,
    speakerId: char?.id,
    modelSpell: profile.modelSpell,
    contextSize: preset?.contextSize ?? 16384,
    maxTokens: preset?.maxTokens ?? 4096,
    promptBlocks,
  });

  const rawTemplate = ST_PROMPT_TEMPLATES[mode] ?? ST_PROMPT_TEMPLATES.scenario;
  let instruction = rawTemplate
    .replace(/\{\{char\}\}/gi, charName)
    .replace(/\{\{user\}\}/gi, userName);
  const sheetAvailable = hasSheetRef || Boolean(
    char?.id && (await prisma.mediaAsset.count({ where: { characterId: char.id, kind: 'sheet' } })) > 0,
  );
  if (sourceMessage) {
    instruction = `Focus specifically on this message from ${charName}:\n"""\n${sourceMessage.slice(0, 2400)}\n"""\n\n${instruction}`;
  }
  if (useAvatarEdit) {
    instruction = `${instruction}\n\n${HF_EDIT_INSTRUCTION}`;
  }
  instruction = `${instruction}\n\n[Framing: Default to a natural camera POV (as if captured by a camera in the scene from the viewer's perspective).]`;
  if (char?.avatarPath) {
    instruction = `${instruction}\n[Identity: Always refer to the avatar reference image for how ${charName} looks (face, hair, proportions, and identity).]`;
  }
  if (sheetAvailable) {
    instruction = `${instruction}\n[Character Sheet: A detailed character sheet image is available/selected—refer to it as the detailed character sheet for ${charName}'s exact multi-angle appearance, hairstyle, body, and outfit.]`;
  }
  if (hint) {
    instruction = `${instruction}\n\nAdditional user direction: ${hint}`;
  }

  // Exact old ST Generate('quiet') pattern: reuse full chat context + append quietPrompt as final user turn
  const messages = [...built.messages, { role: 'user' as const, content: instruction }];
  const apiKey = profile.secretKeyName
    ? getSecret(profile.secretKeyName)
    : (profile.providerType === 'colab' ? getSecret('GATEWAY_API_KEY') : '');

  const ac = new AbortController();
  const onAbort = () => ac.abort();
  c.req.raw.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ac.abort(), 45000);

  let fullContent = '';
  let sawReasoning = false;
  let streamErr = '';
  try {
    for await (const ev of streamOpenAICompletion({
      baseUrl: profile.baseUrl,
      apiKey,
      providerType: profile.providerType,
      model: profile.modelId,
      messages,
      temperature: preset?.temperature ?? 0.85,
      topP: preset?.topP ?? 0.92,
      minP: preset?.minP ?? 0.05,
      topK: preset?.topK ?? 0,
      repPen: preset?.repPen ?? 1.08,
      presencePen: preset?.presencePen ?? 0,
      dryMultiplier: preset?.dryMultiplier ?? 0,
      reasoningEffort: preset?.reasoningEffort ?? 'low',
      maxTokens: preset?.maxTokens ?? 4096,
      extraBody,
      signal: ac.signal,
    })) {
      if (ev.type === 'error') {
        streamErr = ev.error ?? 'Stream error';
        break;
      }
      if (ev.type === 'reasoning' && ev.text) sawReasoning = true;
      else if (ev.type === 'token' && ev.text) fullContent += ev.text;
    }

    if (streamErr) {
      return c.json({ prompt: fallbackPrompt, fallback: true, error: streamErr });
    }
    const cleaned = processQuietReply(fullContent, useAvatarEdit || mode === 'scenario');
    if (!cleaned) {
      return c.json({
        prompt: fallbackPrompt,
        fallback: true,
        error: sawReasoning || /<think>/i.test(fullContent)
          ? 'Model spent all tokens on reasoning without outputting a prompt.'
          : 'Prompt generation produced no text.',
      });
    }
    return c.json({ prompt: cleaned, fallback: false });
  } catch (err: any) {
    return c.json({
      prompt: fallbackPrompt,
      fallback: true,
      error: err?.name === 'AbortError' ? 'Prompt draft timed out (45s).' : (err?.message ?? 'Prompt draft failed.'),
    });
  } finally {
    clearTimeout(timer);
    c.req.raw.signal.removeEventListener('abort', onAbort);
  }
});
