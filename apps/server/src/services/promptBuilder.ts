import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_PROMPT_BLOCKS, type PromptBlock } from '@silliertavern/shared';
import { ASSETS_DIR, prisma } from '../db/client';

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}

export interface MatchedLoreInfo {
  id: string;
  lorebookName: string;
  title: string;
  matchedKey: string;
  position: string;
}

export interface BuiltPrompt {
  messages: OpenAIMessage[];
  matchedLore: MatchedLoreInfo[];
  estimatedTokens: number;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.8);
}

function applyMacros(text: string, charName: string, userName: string): string {
  return text
    .replace(/\{\{char\}\}/gi, charName)
    .replace(/\{\{user\}\}/gi, userName);
}

function toDataUrlIfExists(relPath: string): string | null {
  const abs = path.resolve(ASSETS_DIR, relPath);
  if (!abs.startsWith(path.resolve(ASSETS_DIR)) || !fs.existsSync(abs)) return null;
  const ext = path.extname(abs).toLowerCase();
  const mime =
    ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
          ? 'image/gif'
          : 'image/png';
  const b64 = fs.readFileSync(abs).toString('base64');
  return `data:${mime};base64,${b64}`;
}

export async function buildChatPrompt(opts: {
  chatId: string;
  speakerId?: string | null;
  modelSpell?: string;
  contextSize?: number;
  maxTokens?: number;
  promptBlocks?: PromptBlock[];
  globalSystemPrompt?: string;
  postHistory?: string;
  excludeMessageId?: string;
}): Promise<BuiltPrompt> {
  const chat = await prisma.chat.findUnique({
    where: { id: opts.chatId },
    include: {
      persona: true,
      members: { include: { character: true }, orderBy: { sortOrder: 'asc' } },
      messages: {
        orderBy: { sortOrder: 'asc' },
        include: { swipes: { orderBy: { swipeIdx: 'asc' } } },
      },
    },
  });
  if (!chat) throw new Error('Chat not found');

  const defaultPersona = chat.persona ?? (await prisma.persona.findFirst({ where: { isDefault: true } }));
  const userName = defaultPersona?.name || 'User';

  const activeSpeaker =
    (opts.speakerId ? chat.members.find((m) => m.characterId === opts.speakerId)?.character : null) ??
    chat.members.find((m) => !m.muted)?.character ??
    chat.members[0]?.character ??
    null;

  const charName = activeSpeaker?.name || 'Assistant';
  const blocks = opts.promptBlocks?.length ? opts.promptBlocks : DEFAULT_PROMPT_BLOCKS;
  const enabledBlocks = blocks.filter((b) => b.enabled);

  // Filter out excluded message (e.g. when regenerating an existing assistant turn)
  const historyRows = chat.messages.filter((m) => m.id !== opts.excludeMessageId);

  // Match lorebooks (global + linked to any member character)
  const memberIds = chat.members.map((m) => m.characterId);
  const lorebooks = await prisma.lorebook.findMany({
    where: {
      OR: [
        { isGlobal: true },
        ...(memberIds.length > 0 ? [{ characters: { some: { characterId: { in: memberIds } } } }] : []),
      ],
    },
    include: { entries: { where: { enabled: true }, orderBy: { priority: 'asc' } } },
  });

  const matchedLore: MatchedLoreInfo[] = [];
  const loreBefore: string[] = [];
  const loreAfter: string[] = [];
  const loreAtDepth: Array<{ depth: number; content: string }> = [];

  for (const book of lorebooks) {
    const scanSlice = historyRows.slice(-Math.max(1, book.scanDepth));
    const haystack = scanSlice
      .map((m) => m.swipes[m.activeSwipeIdx]?.content ?? m.swipes[0]?.content ?? '')
      .join('\n');

    let usedBudget = 0;
    for (const entry of book.entries) {
      let keys: string[] = [];
      try {
        keys = JSON.parse(entry.keysJson);
      } catch {
        keys = [];
      }
      let matchedKey: string | null = null;
      for (const rawKey of keys) {
        const k = rawKey.trim();
        if (!k) continue;
        if (entry.isRegex) {
          try {
            if (new RegExp(k, 'i').test(haystack)) {
              matchedKey = k;
              break;
            }
          } catch {
            // ignore invalid regex
          }
        } else if (haystack.toLowerCase().includes(k.toLowerCase())) {
          matchedKey = k;
          break;
        }
      }
      if (!matchedKey) continue;

      const content = applyMacros(entry.content, charName, userName).trim();
      if (!content) continue;
      const cost = estimateTokens(content);
      if (usedBudget + cost > book.tokenBudget) continue;
      usedBudget += cost;

      matchedLore.push({
        id: entry.id,
        lorebookName: book.name,
        title: entry.title,
        matchedKey,
        position: entry.position,
      });

      if (entry.position === 'after_char') loreAfter.push(content);
      else if (entry.position === 'depth') loreAtDepth.push({ depth: entry.depth, content });
      else loreBefore.push(content);
    }
  }

  // Build character block (single or group roster)
  const buildCharBlock = (): string => {
    if (!activeSpeaker) return '';
    const parts: string[] = [];
    if (chat.isGroup && chat.members.length > 1) {
      const roster = chat.members
        .map((m) => `- ${m.character.name}${m.muted ? ' (silent)' : ''}: ${m.character.description.slice(0, 260)}`)
        .join('\n');
      parts.push(`[Group scene participants]\n${roster}`);
      parts.push(`[Respond strictly as ${activeSpeaker.name}]`);
    }
    if (activeSpeaker.systemPrompt) parts.push(activeSpeaker.systemPrompt);
    if (activeSpeaker.description) parts.push(`Character (${activeSpeaker.name}):\n${activeSpeaker.description}`);
    if (activeSpeaker.personality) parts.push(`Personality: ${activeSpeaker.personality}`);
    if (activeSpeaker.scenario) parts.push(`Scenario: ${activeSpeaker.scenario}`);
    if (activeSpeaker.mesExample) parts.push(`Example dialogue:\n${activeSpeaker.mesExample}`);
    return applyMacros(parts.join('\n\n'), charName, userName).trim();
  };

  const personaText = defaultPersona?.description
    ? applyMacros(`User persona (${userName}):\n${defaultPersona.description}`, charName, userName)
    : '';

  const systemPartsBeforeHistory: string[] = [];
  const systemPartsAfterHistory: string[] = [];
  let seenHistory = false;

  // Inject saved chat summary (SillyTavern-style memory) if present
  let chatSummary = '';
  try {
    const meta = JSON.parse(chat.groupSettingsJson || '{}');
    if (typeof meta?.summary === 'string') chatSummary = meta.summary.trim();
  } catch {}
  if (chatSummary) {
    systemPartsBeforeHistory.push(`[Summary: ${applyMacros(chatSummary, charName, userName)}]`);
  }

  for (const block of enabledBlocks) {
    if (block.id === 'history') {
      seenHistory = true;
      continue;
    }
    let chunk = '';
    if (block.id === 'model_spell' && opts.modelSpell?.trim()) {
      chunk = applyMacros(opts.modelSpell.trim(), charName, userName);
    } else if (block.id === 'system' && opts.globalSystemPrompt?.trim()) {
      chunk = applyMacros(opts.globalSystemPrompt.trim(), charName, userName);
    } else if (block.id === 'persona' && personaText) {
      chunk = personaText;
    } else if (block.id === 'character') {
      chunk = buildCharBlock();
    } else if (block.id === 'lorebook') {
      chunk = [...loreBefore, ...loreAfter].join('\n\n');
    } else if (block.id === 'post_history' && opts.postHistory?.trim()) {
      chunk = applyMacros(opts.postHistory.trim(), charName, userName);
    }

    if (!chunk) continue;
    if (seenHistory) systemPartsAfterHistory.push(chunk);
    else systemPartsBeforeHistory.push(chunk);
  }

  const contextLimit = Math.max(2048, opts.contextSize ?? 16384);
  const reserveOut = Math.min(opts.maxTokens ?? 1024, Math.floor(contextLimit * 0.4));
  const staticSysText = [...systemPartsBeforeHistory, ...systemPartsAfterHistory].join('\n\n');
  let remainingBudget = Math.max(512, contextLimit - reserveOut - estimateTokens(staticSysText));

  // Trim chat history from newest backwards to fit token budget
  const selectedHistory: OpenAIMessage[] = [];
  for (let i = historyRows.length - 1; i >= 0; i--) {
    const row = historyRows[i];
    const swipe = row.swipes[row.activeSwipeIdx] ?? row.swipes[0];
    const rawText = swipe?.content ?? '';
    const text = chat.isGroup && row.role === 'assistant' && row.speakerName
      ? `${row.speakerName}: ${rawText}`
      : rawText;
    const cost = estimateTokens(text) + 8;
    if (selectedHistory.length > 0 && remainingBudget - cost < 0) break;
    remainingBudget -= cost;

    let mediaPaths: string[] = [];
    try {
      mediaPaths = JSON.parse(swipe?.mediaPathsJson || '[]');
    } catch {
      mediaPaths = [];
    }

    const imageDataUrls = mediaPaths
      .filter((p) => !/\.(mp4|webm)(\?|$)/i.test(p) && !p.startsWith('data:video/'))
      .map((p) => (p.startsWith('data:') || /^https?:\/\//i.test(p) ? p : toDataUrlIfExists(p)))
      .filter((u): u is string => Boolean(u));

    const role = row.role === 'user' ? 'user' : row.role === 'system' ? 'system' : 'assistant';
    if (imageDataUrls.length > 0 && role === 'user') {
      selectedHistory.unshift({
        role,
        content: [
          { type: 'text', text: text || 'Describe or react to this image.' },
          ...imageDataUrls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
        ],
      });
    } else {
      selectedHistory.unshift({ role, content: text });
    }
  }

  // Inject depth-positioned lore entries
  for (const item of loreAtDepth) {
    const insertIdx = Math.max(0, selectedHistory.length - Math.max(0, item.depth));
    selectedHistory.splice(insertIdx, 0, { role: 'system', content: item.content });
  }

  const finalMessages: OpenAIMessage[] = [];
  if (systemPartsBeforeHistory.length > 0) {
    finalMessages.push({ role: 'system', content: systemPartsBeforeHistory.join('\n\n') });
  }
  finalMessages.push(...selectedHistory);
  if (systemPartsAfterHistory.length > 0) {
    finalMessages.push({ role: 'system', content: systemPartsAfterHistory.join('\n\n') });
  }

  const totalTokens = finalMessages.reduce(
    (sum, m) => sum + estimateTokens(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)),
    0,
  );

  return { messages: finalMessages, matchedLore, estimatedTokens: totalTokens };
}
