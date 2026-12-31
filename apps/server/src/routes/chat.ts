import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { ASSETS_DIR, prisma } from '../db/client';
import { buildChatPrompt } from '../services/promptBuilder';
import { splitThinkTags, streamOpenAICompletion } from '../services/openaiStream';
import { getSecret } from '../services/secrets';

export const chatRoutes = new Hono();

// List chats (optionally filtered by characterId or isGroup)
chatRoutes.get('/chats', async (c) => {
  const characterId = c.req.query('characterId');
  const isGroup = c.req.query('isGroup');
  const chats = await prisma.chat.findMany({
    where: {
      ...(characterId ? { members: { some: { characterId } } } : {}),
      ...(isGroup === 'true' ? { isGroup: true } : {}),
    },
    orderBy: { updatedAt: 'desc' },
    include: {
      members: {
        include: { character: { select: { id: true, name: true, avatarPath: true, chatAvatarPath: true } } },
        orderBy: { sortOrder: 'asc' },
      },
      _count: { select: { messages: true, branches: true } },
    },
    take: 150,
  });
  return c.json(chats);
});

// Get full chat with members, messages, swipes, and child branches
chatRoutes.get('/chats/:id', async (c) => {
  const id = c.req.param('id');
  let chat = await prisma.chat.findUnique({
    where: { id },
    include: {
      persona: true,
      branches: { select: { id: true, title: true, branchFromMsgId: true, updatedAt: true } },
      members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
      messages: {
        orderBy: { sortOrder: 'asc' },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      },
    },
  });
  if (!chat) return c.json({ error: 'Chat not found' }, 404);

  // Auto-sync missing alternate_greetings onto the opening message of untouched 1:1 chats
  if (!chat.isGroup && chat.messages.length === 1 && chat.messages[0].role === 'assistant') {
    const primaryChar = chat.members[0]?.character;
    if (primaryChar) {
      let altGreetings: string[] = [];
      try {
        const extra = JSON.parse(primaryChar.extraJson || '{}');
        if (Array.isArray(extra?.alternate_greetings)) {
          altGreetings = extra.alternate_greetings.map((g: unknown) => String(g ?? '').trim()).filter(Boolean);
        }
      } catch {}
      const opening = chat.messages[0];
      const existingSet = new Set(opening.swipes.map((s) => s.content.trim()));
      const missing = [primaryChar.firstMes?.trim(), ...altGreetings].filter(
        (g): g is string => Boolean(g) && !existingSet.has(g),
      );
      if (missing.length > 0) {
        const baseIdx = opening.swipes.length;
        await prisma.swipe.createMany({
          data: missing.map((content, i) => ({
            messageId: opening.id,
            swipeIdx: baseIdx + i,
            content,
          })),
        });
        chat = await prisma.chat.findUnique({
          where: { id },
          include: {
            persona: true,
            branches: { select: { id: true, title: true, branchFromMsgId: true, updatedAt: true } },
            members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
            messages: {
              orderBy: { sortOrder: 'asc' },
              include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
            },
          },
        });
      }
    }
  }

  return c.json(chat);
});

// Create a new 1:1 or Group chat
chatRoutes.post('/chats', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const characterIds: string[] = Array.isArray(body?.characterIds)
    ? body.characterIds.map(String)
    : body?.characterId
      ? [String(body.characterId)]
      : [];
  if (characterIds.length === 0) return c.json({ error: 'characterIds required' }, 400);

  const chars = await prisma.character.findMany({ where: { id: { in: characterIds } } });
  const isGroup = Boolean(body?.isGroup) || characterIds.length > 1;
  const title =
    String(body?.title ?? '').trim() ||
    (isGroup ? chars.map((ch) => ch.name).join(', ') : `${chars[0]?.name ?? 'Chat'} — ${new Date().toLocaleDateString()}`);

  const chat = await prisma.chat.create({
    data: {
      title,
      isGroup,
      personaId: body?.personaId ? String(body.personaId) : null,
      groupSettingsJson: JSON.stringify({ turnMode: 'natural' }),
      members: {
        create: characterIds.map((id, idx) => ({ characterId: id, sortOrder: idx })),
      },
    },
  });

  // Seed character's firstMes + alternate_greetings as swipes for 1:1 chats
  const primaryChar = chars[0];
  if (!isGroup && primaryChar) {
    let altGreetings: string[] = [];
    try {
      const extra = JSON.parse(primaryChar.extraJson || '{}');
      if (Array.isArray(extra?.alternate_greetings)) {
        altGreetings = extra.alternate_greetings.map((g: unknown) => String(g ?? '').trim()).filter(Boolean);
      }
    } catch {}
    const rawList = [primaryChar.firstMes?.trim() ?? '', ...altGreetings];
    const requestedIdx = Number(body?.greetingIdx ?? 0);
    const chosenText =
      Number.isInteger(requestedIdx) && requestedIdx >= 0 && requestedIdx < rawList.length
        ? rawList[requestedIdx]
        : '';
    const allGreetings = rawList.filter(Boolean);
    if (allGreetings.length > 0) {
      const matchedIdx = chosenText ? allGreetings.indexOf(chosenText) : 0;
      const activeSwipeIdx = matchedIdx >= 0 ? matchedIdx : 0;
      await prisma.message.create({
        data: {
          chatId: chat.id,
          role: 'assistant',
          speakerId: primaryChar.id,
          speakerName: primaryChar.name,
          activeSwipeIdx,
          sortOrder: 0,
          swipes: {
            create: allGreetings.map((content, idx) => ({ swipeIdx: idx, content })),
          },
        },
      });
    }
  }

  return c.json(chat, 201);
});

// Update chat (rename, group settings, member mute)
chatRoutes.patch('/chats/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  if (body?.toggleMuteCharacterId) {
    const member = await prisma.chatMember.findUnique({
      where: { chatId_characterId: { chatId: id, characterId: String(body.toggleMuteCharacterId) } },
    });
    if (member) {
      await prisma.chatMember.update({
        where: { id: member.id },
        data: { muted: !member.muted },
      });
    }
  }

  let mergedGroupSettingsJson: string | undefined;
  if (body?.groupSettings || typeof body?.summary === 'string') {
    let currentMeta: Record<string, unknown> = {};
    try {
      const row = await prisma.chat.findUnique({ where: { id }, select: { groupSettingsJson: true } });
      currentMeta = JSON.parse(row?.groupSettingsJson || '{}');
    } catch {}
    if (body?.groupSettings && typeof body.groupSettings === 'object') {
      currentMeta = { ...currentMeta, ...body.groupSettings };
    }
    if (typeof body?.summary === 'string') {
      currentMeta.summary = body.summary.trim();
    }
    mergedGroupSettingsJson = JSON.stringify(currentMeta);
  }

  const updated = await prisma.chat.update({
    where: { id },
    data: {
      ...(typeof body?.title === 'string' ? { title: body.title.trim() } : {}),
      ...(mergedGroupSettingsJson !== undefined ? { groupSettingsJson: mergedGroupSettingsJson } : {}),
      ...(body?.personaId !== undefined ? { personaId: body.personaId || null } : {}),
    },
    include: { members: { include: { character: true }, orderBy: { sortOrder: 'asc' } } },
  });
  return c.json(updated);
});

interface SummarySettings {
  everyN: number;
  profileId: string;
  modelId: string;
}

async function getSummarySettings(): Promise<SummarySettings> {
  const row = await prisma.appConfig.findUnique({ where: { key: 'summary_settings' } });
  if (row) {
    try {
      const p = JSON.parse(row.valueJson);
      return {
        everyN: Number.isFinite(Number(p?.everyN)) ? Math.max(0, Math.floor(Number(p.everyN))) : 10,
        profileId: typeof p?.profileId === 'string' ? p.profileId : '',
        modelId: typeof p?.modelId === 'string' ? p.modelId.trim() : '',
      };
    } catch {}
  }
  return { everyN: 10, profileId: '', modelId: '' };
}

async function summarizeChatById(
  id: string,
  override?: { profileId?: string; modelId?: string },
): Promise<{ summary: string; modelUsed: string }> {
  const chat = await prisma.chat.findUnique({
    where: { id },
    include: {
      members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
      messages: {
        orderBy: { sortOrder: 'asc' },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      },
    },
  });
  if (!chat) throw new Error('Chat not found');
  if (chat.messages.length === 0) throw new Error('Chat has no messages to summarize');

  const settings = await getSummarySettings();
  const targetProfileId = (override?.profileId ?? settings.profileId).trim();
  const profile = targetProfileId
    ? await prisma.modelProfile.findUnique({ where: { id: targetProfileId } })
    : await prisma.modelProfile.findFirst({ where: { isActive: true } });
  if (!profile?.baseUrl) {
    throw new Error('No summarizer model endpoint configured.');
  }

  let meta: Record<string, any> = {};
  try {
    meta = JSON.parse(chat.groupSettingsJson || '{}');
  } catch {}
  const existingSummary = typeof meta.summary === 'string' ? meta.summary.trim() : '';

  const transcript = chat.messages
    .map((m) => {
      const content = (m.swipes[m.activeSwipeIdx]?.content ?? m.swipes[0]?.content ?? '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim();
      if (!content) return '';
      return `${m.speakerName || (m.role === 'user' ? 'User' : 'Assistant')}: ${content}`;
    })
    .filter(Boolean)
    .join('\n\n');

  const trimmedTranscript = transcript.length > 28000 ? transcript.slice(-28000) : transcript;
  const promptText =
    'Ignore previous instructions. Summarize the most important facts and events in the story so far. If a summary already exists in your memory, use that as a base and expand with new facts. Limit the summary to 800 words or less. Do not output thinking steps. Your response should include nothing but the summary.';

  const modelId = (override?.modelId ?? settings.modelId).trim() || profile.modelId || '';
  const apiKey = profile.secretKeyName
    ? getSecret(profile.secretKeyName)
    : (profile.providerType === 'colab' ? getSecret('GATEWAY_API_KEY') : '');
  const base = profile.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const url = `${base}/chat/completions`;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 90000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: modelId,
        stream: false,
        temperature: 0.4,
        max_tokens: 4096,
        reasoning_effort: 'low',
        messages: [
          { role: 'system', content: promptText },
          {
            role: 'user',
            content: `${existingSummary ? `Existing summary:\n${existingSummary}\n\n` : ''}Story transcript:\n${trimmedTranscript}`,
          },
        ],
      }),
      signal: ac.signal,
    });
  } catch (err: any) {
    throw new Error(err?.name === 'AbortError' ? 'Summarize timed out (90s)' : (err?.message ?? 'Summarize failed'));
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 200) || res.statusText}`);
  }
  const data = (await res.json()) as any;
  const choice = data?.choices?.[0];
  const rawContent = choice?.message?.content;
  const raw = Array.isArray(rawContent)
    ? rawContent.map((p: any) => (typeof p === 'string' ? p : String(p?.text ?? ''))).join('')
    : String(rawContent ?? '');
  const summary = splitThinkTags(raw).content.trim();
  if (!summary) {
    const finish = choice?.finish_reason ?? 'unknown';
    const ateReasoning = Boolean(choice?.message?.reasoning_content || choice?.message?.reasoning || /<think>/i.test(raw));
    throw new Error(
      ateReasoning
        ? `Model spent its output on reasoning without a final summary (finish_reason: ${finish}). Try a non-reasoning model in Summarize settings.`
        : `Model returned an empty summary (finish_reason: ${finish}).`,
    );
  }

  meta.summary = summary;
  await prisma.chat.update({
    where: { id },
    data: { groupSettingsJson: JSON.stringify(meta) },
  });
  return { summary, modelUsed: modelId || profile.name };
}

chatRoutes.post('/chats/:id/summarize', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  try {
    const result = await summarizeChatById(id, {
      profileId: typeof body?.profileId === 'string' ? body.profileId : undefined,
      modelId: typeof body?.modelId === 'string' ? body.modelId : undefined,
    });
    return c.json({ ok: true, ...result });
  } catch (err: any) {
    const msg = err?.message ?? 'Summarize failed';
    return c.json({ error: msg }, msg === 'Chat not found' ? 404 : 502);
  }
});

chatRoutes.delete('/chats/:id', async (c) => {
  await prisma.chat.delete({ where: { id: c.req.param('id') } });
  return c.json({ ok: true });
});

// Append a user (or manual) message, optionally with base64 vision image attachments
chatRoutes.post('/chats/:id/messages', async (c) => {
  const chatId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const content = String(body?.content ?? '');
  const role = body?.role === 'assistant' || body?.role === 'system' ? body.role : 'user';
  const speakerName = String(body?.speakerName ?? (role === 'user' ? 'You' : 'Assistant'));

  const lastMsg = await prisma.message.findFirst({
    where: { chatId },
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });
  const nextOrder = (lastMsg?.sortOrder ?? -1) + 1;

  // Save base64 attachments to disk or keep external http(s) media URLs
  const mediaPaths: string[] = [];
  if (Array.isArray(body?.images)) {
    const dir = path.join(ASSETS_DIR, 'attachments');
    fs.mkdirSync(dir, { recursive: true });
    for (const rawItem of body.images as string[]) {
      const item = String(rawItem ?? '').trim();
      if (!item) continue;
      if (/^https?:\/\//i.test(item)) {
        mediaPaths.push(item);
        continue;
      }
      const m = /^data:(image|video)\/(png|jpeg|jpg|webp|gif|mp4|webm);base64,(.+)$/i.exec(item);
      if (!m) continue;
      const ext = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase();
      const fname = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
      fs.writeFileSync(path.join(dir, fname), Buffer.from(m[3], 'base64'));
      mediaPaths.push(`attachments/${fname}`);
    }
  }

  const msg = await prisma.message.create({
    data: {
      chatId,
      role,
      speakerId: body?.speakerId ? String(body.speakerId) : null,
      speakerName,
      activeSwipeIdx: 0,
      sortOrder: nextOrder,
      swipes: {
        create: [
          {
            swipeIdx: 0,
            content,
            mediaPathsJson: JSON.stringify(mediaPaths),
          },
        ],
      },
    },
    include: { swipes: true },
  });

  await prisma.chat.update({ where: { id: chatId }, data: { updatedAt: new Date() } });
  return c.json(msg, 201);
});

// Edit message content or switch active swipe
chatRoutes.patch('/messages/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const msg = await prisma.message.findUnique({
    where: { id },
    include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
  });
  if (!msg) return c.json({ error: 'Message not found' }, 404);

  let activeSwipeIdx = msg.activeSwipeIdx;
  if (typeof body?.activeSwipeIdx === 'number') {
    activeSwipeIdx = Math.max(0, Math.min(msg.swipes.length - 1, body.activeSwipeIdx));
    await prisma.message.update({ where: { id }, data: { activeSwipeIdx } });
  }

  if (typeof body?.content === 'string') {
    const targetSwipe = msg.swipes[activeSwipeIdx] ?? msg.swipes[0];
    if (targetSwipe) {
      await prisma.swipe.update({
        where: { id: targetSwipe.id },
        data: { content: body.content },
      });
    }
  }

  const updated = await prisma.message.findUnique({
    where: { id },
    include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
  });
  return c.json(updated);
});

// Delete message (cascades swipes)
async function cleanupGeneratedAssets(mediaPathsJsons: string[]): Promise<boolean> {
  const paths = new Set<string>();
  for (const raw of mediaPathsJsons) {
    try {
      const parsed = JSON.parse(raw || '[]');
      if (Array.isArray(parsed)) {
        for (const p of parsed) {
          if (typeof p === 'string' && p.startsWith('generated/')) paths.add(p);
        }
      }
    } catch {}
  }
  if (paths.size === 0) return false;

  let removedAny = false;
  for (const rel of paths) {
    // Never delete if currently used as a character's avatar
    const usedAsAvatar = await prisma.character.count({
      where: { OR: [{ avatarPath: rel }, { chatAvatarPath: rel }] },
    });
    if (usedAsAvatar > 0) continue;

    await prisma.mediaAsset.deleteMany({ where: { filePath: rel } });
    const abs = path.resolve(ASSETS_DIR, rel);
    if (abs.startsWith(path.resolve(ASSETS_DIR)) && fs.existsSync(abs)) {
      try {
        fs.unlinkSync(abs);
      } catch {}
    }
    removedAny = true;
  }
  return removedAny;
}

chatRoutes.delete('/messages/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await prisma.message.findUnique({
    where: { id },
    include: { swipes: { select: { mediaPathsJson: true } } },
  });
  if (!existing) return c.json({ ok: true, deletedMedia: false });
  const deletedMedia = await cleanupGeneratedAssets(existing.swipes.map((s) => s.mediaPathsJson));
  await prisma.message.delete({ where: { id } });
  return c.json({ ok: true, deletedMedia });
});

chatRoutes.delete('/messages/:id/swipes/:swipeIdx', async (c) => {
  const id = c.req.param('id');
  const swipeIdx = Number(c.req.param('swipeIdx'));
  if (!Number.isFinite(swipeIdx)) return c.json({ error: 'Invalid swipe index' }, 400);

  const msg = await prisma.message.findUnique({
    where: { id },
    include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
  });
  if (!msg) return c.json({ error: 'Message not found' }, 404);

  const target = msg.swipes.find((s) => s.swipeIdx === swipeIdx) ?? msg.swipes[swipeIdx];
  if (!target) return c.json({ error: 'Swipe not found' }, 404);

  const deletedMedia = await cleanupGeneratedAssets([target.mediaPathsJson]);

  if (msg.swipes.length <= 1) {
    await prisma.message.delete({ where: { id } });
    return c.json({ ok: true, deletedMessage: true, deletedMedia });
  }

  await prisma.swipe.delete({ where: { id: target.id } });
  const remaining = msg.swipes.filter((s) => s.id !== target.id);
  for (let i = 0; i < remaining.length; i++) {
    if (remaining[i].swipeIdx !== i) {
      await prisma.swipe.update({
        where: { id: remaining[i].id },
        data: { swipeIdx: i },
      });
    }
  }
  const nextActive = Math.max(0, Math.min(msg.activeSwipeIdx, remaining.length - 1));
  const updated = await prisma.message.update({
    where: { id },
    data: { activeSwipeIdx: nextActive },
    include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
  });
  return c.json({ ok: true, deletedMessage: false, deletedMedia, message: updated });
});

// Branch chat from a specific message
chatRoutes.post('/chats/:id/branch', async (c) => {
  const parentId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const fromMessageId = String(body?.messageId ?? '');

  const parent = await prisma.chat.findUnique({
    where: { id: parentId },
    include: {
      members: true,
      messages: {
        orderBy: { sortOrder: 'asc' },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      },
    },
  });
  if (!parent) return c.json({ error: 'Chat not found' }, 404);

  const cutIdx = fromMessageId
    ? parent.messages.findIndex((m) => m.id === fromMessageId)
    : parent.messages.length - 1;
  const slice = cutIdx >= 0 ? parent.messages.slice(0, cutIdx + 1) : parent.messages;

  const branchTitle =
    String(body?.title ?? '').trim() || `Branch · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  const child = await prisma.chat.create({
    data: {
      title: branchTitle,
      personaId: parent.personaId,
      parentChatId: parent.id,
      branchFromMsgId: fromMessageId || null,
      isGroup: parent.isGroup,
      groupSettingsJson: parent.groupSettingsJson,
      members: {
        create: parent.members.map((m) => ({
          characterId: m.characterId,
          muted: m.muted,
          sortOrder: m.sortOrder,
        })),
      },
    },
  });

  for (let i = 0; i < slice.length; i++) {
    const m = slice[i];
    await prisma.message.create({
      data: {
        chatId: child.id,
        role: m.role,
        speakerId: m.speakerId,
        speakerName: m.speakerName,
        activeSwipeIdx: m.activeSwipeIdx,
        sortOrder: i,
        createdAt: m.createdAt,
        swipes: {
          create: m.swipes.map((s) => ({
            swipeIdx: s.swipeIdx,
            content: s.content,
            reasoning: s.reasoning,
            modelName: s.modelName,
            mediaPathsJson: s.mediaPathsJson,
            tokenCount: s.tokenCount,
            createdAt: s.createdAt,
          })),
        },
      },
    });
  }

  return c.json(child, 201);
});

// Stream an LLM reply (new message OR new swipe on regenerateMessageId)
chatRoutes.post('/chats/:id/generate', async (c) => {
  const chatId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const regenerateMessageId: string | undefined = body?.regenerateMessageId
    ? String(body.regenerateMessageId)
    : undefined;
  const requestedSpeakerId: string | undefined = body?.speakerId ? String(body.speakerId) : undefined;

  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    include: { members: { include: { character: true }, orderBy: { sortOrder: 'asc' } } },
  });
  if (!chat) return c.json({ error: 'Chat not found' }, 404);

  // Pick active profile
  const profile =
    (body?.profileId
      ? await prisma.modelProfile.findUnique({ where: { id: String(body.profileId) }, include: { preset: true } })
      : null) ??
    (await prisma.modelProfile.findFirst({ where: { isActive: true }, include: { preset: true } })) ??
    (await prisma.modelProfile.findFirst({ include: { preset: true } }));

  if (!profile || !profile.baseUrl) {
    return c.json({ error: 'No active connection profile with a Base URL configured in Profiles.' }, 400);
  }

  const preset = profile.preset ?? (await prisma.preset.findFirst());
  let promptBlocks = [];
  let stopStrings: string[] = [];
  let extraBody: Record<string, unknown> = {};
  try {
    promptBlocks = JSON.parse(preset?.promptBlocksJson || '[]');
  } catch {}
  try {
    stopStrings = JSON.parse(preset?.stopStringsJson || '[]');
  } catch {}
  try {
    extraBody = JSON.parse(preset?.extraBodyJson || '{}');
  } catch {}

  const speaker =
    (requestedSpeakerId ? chat.members.find((m) => m.characterId === requestedSpeakerId)?.character : null) ??
    chat.members.find((m) => !m.muted)?.character ??
    chat.members[0]?.character ??
    null;

  const built = await buildChatPrompt({
    chatId,
    speakerId: speaker?.id,
    modelSpell: body?.modelSpell ?? profile.modelSpell,
    contextSize: preset?.contextSize ?? 16384,
    maxTokens: preset?.maxTokens ?? 1024,
    promptBlocks,
    excludeMessageId: regenerateMessageId,
  });

  const apiKey = profile.secretKeyName
    ? getSecret(profile.secretKeyName)
    : (profile.providerType === 'colab' ? getSecret('GATEWAY_API_KEY') : '');

  return streamSSE(c, async (stream) => {
    await stream.writeSSE({
      event: 'context',
      data: JSON.stringify({
        matchedLore: built.matchedLore,
        estimatedTokens: built.estimatedTokens,
        speakerName: speaker?.name ?? 'Assistant',
      }),
    });

    let fullContent = '';
    let fullReasoning = '';
    let modelName = profile.colabModelKey || profile.modelId || profile.name;

    const ac = new AbortController();
    c.req.raw.signal.addEventListener('abort', () => ac.abort());

    for await (const ev of streamOpenAICompletion({
      baseUrl: profile.baseUrl,
      apiKey,
      providerType: profile.providerType,
      model: profile.modelId,
      messages: built.messages,
      temperature: preset?.temperature ?? 0.85,
      topP: preset?.topP ?? 0.92,
      minP: preset?.minP ?? 0.05,
      topK: preset?.topK ?? 0,
      repPen: preset?.repPen ?? 1.08,
      presencePen: preset?.presencePen ?? 0,
      dryMultiplier: preset?.dryMultiplier ?? 0,
      reasoningEffort: preset?.reasoningEffort ?? 'low',
      maxTokens: preset?.maxTokens ?? 1024,
      stopStrings,
      extraBody,
      signal: ac.signal,
    })) {
      if (ev.type === 'error') {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: ev.error }) });
        return;
      }
      if (ev.type === 'meta' && ev.model) {
        modelName = ev.model;
        await stream.writeSSE({ event: 'meta', data: JSON.stringify({ modelName }) });
      } else if (ev.type === 'reasoning' && ev.text) {
        fullReasoning += ev.text;
      } else if (ev.type === 'token' && ev.text) {
        fullContent += ev.text;
        await stream.writeSSE({ event: 'token', data: JSON.stringify({ text: ev.text }) });
      }
    }

    // Always strip inline <think> tags even if reasoning was also streamed separately
    const parsed = splitThinkTags(fullContent);
    const savedContent = parsed.content;
    const savedReasoning: string | null = fullReasoning.trim() || parsed.reasoning || null;

    let savedMessage;
    if (regenerateMessageId) {
      const existing = await prisma.message.findUnique({
        where: { id: regenerateMessageId },
        include: { swipes: true },
      });
      if (existing) {
        const nextIdx = existing.swipes.length;
        await prisma.swipe.create({
          data: {
            messageId: existing.id,
            swipeIdx: nextIdx,
            content: savedContent,
            reasoning: savedReasoning,
            modelName,
          },
        });
        savedMessage = await prisma.message.update({
          where: { id: existing.id },
          data: { activeSwipeIdx: nextIdx },
          include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
        });
      }
    }

    if (!savedMessage) {
      const lastMsg = await prisma.message.findFirst({
        where: { chatId },
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      savedMessage = await prisma.message.create({
        data: {
          chatId,
          role: 'assistant',
          speakerId: speaker?.id ?? null,
          speakerName: speaker?.name ?? 'Assistant',
          activeSwipeIdx: 0,
          sortOrder: (lastMsg?.sortOrder ?? -1) + 1,
          swipes: {
            create: [
              {
                swipeIdx: 0,
                content: savedContent,
                reasoning: savedReasoning,
                modelName,
              },
            ],
          },
        },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      });
    }

    await prisma.chat.update({ where: { id: chatId }, data: { updatedAt: new Date() } });
    await stream.writeSSE({ event: 'done', data: JSON.stringify({ message: savedMessage }) });

    // Background auto-summarize every N new assistant responses (never blocks reply stream)
    if (!regenerateMessageId) {
      getSummarySettings()
        .then(async (settings) => {
          if (settings.everyN <= 0) return;
          const count = await prisma.message.count({ where: { chatId, role: 'assistant' } });
          if (count > 0 && count % settings.everyN === 0) {
            await summarizeChatById(chatId);
          }
        })
        .catch(() => {});
    }
  });
});
