import type {
  CharacterSummary,
  ChatDetail,
  ChatSummary,
  GpuStatus,
  LorebookSummary,
  MatchedLore,
  Message,
  ModelProfile,
  Persona,
  Preset,
} from './types';

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err?.error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => req<{ ok: boolean; counts: Record<string, number> }>('/api/health'),
  characters: (q = '') => req<CharacterSummary[]>(`/api/characters${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  character: (id: string) => req<CharacterSummary>(`/api/characters/${id}`),
  updateCharacter: (id: string, payload: Record<string, unknown>) =>
    req<CharacterSummary>(`/api/characters/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteCharacter: (id: string) => req<{ ok: boolean }>(`/api/characters/${id}`, { method: 'DELETE' }),
  linkLorebook: (characterId: string, lorebookId: string) =>
    req<{ ok: boolean }>(`/api/characters/${characterId}/lorebooks`, { method: 'POST', body: JSON.stringify({ lorebookId }) }),
  unlinkLorebook: (characterId: string, lorebookId: string) =>
    req<{ ok: boolean }>(`/api/characters/${characterId}/lorebooks/${lorebookId}`, { method: 'DELETE' }),
  autolinkLorebooks: (characterId: string) =>
    req<{ ok: boolean; linked: string[] }>(`/api/characters/${characterId}/lorebooks/autolink`, { method: 'POST' }),
  updateLorebook: (id: string, payload: { isGlobal?: boolean }) =>
    req<LorebookSummary>(`/api/lorebooks/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  addCharacterMedia: (id: string, payload: { url?: string; dataUrl?: string }) =>
    req<any>(`/api/characters/${id}/media`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteMedia: (id: string) => req<{ ok: boolean }>(`/api/media/${id}`, { method: 'DELETE' }),
  setCharacterAvatar: (id: string, filePath: string) =>
    req<CharacterSummary>(`/api/characters/${id}/set-avatar`, {
      method: 'POST',
      body: JSON.stringify({ filePath }),
    }),

  chats: (params?: { characterId?: string; isGroup?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.characterId) qs.set('characterId', params.characterId);
    if (params?.isGroup) qs.set('isGroup', 'true');
    const s = qs.toString();
    return req<ChatSummary[]>(`/api/chats${s ? `?${s}` : ''}`);
  },
  chat: (id: string) => req<ChatDetail>(`/api/chats/${id}`),
  createChat: (payload: { characterIds: string[]; title?: string; isGroup?: boolean; greetingIdx?: number }) =>
    req<ChatSummary>('/api/chats', { method: 'POST', body: JSON.stringify(payload) }),
  updateChat: (id: string, payload: Record<string, unknown>) =>
    req<ChatDetail>(`/api/chats/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  summarizeChat: (id: string, opts?: { profileId?: string; modelId?: string }) =>
    req<{ ok: boolean; summary: string; modelUsed?: string }>(`/api/chats/${id}/summarize`, {
      method: 'POST',
      body: JSON.stringify(opts ?? {}),
    }),
  deleteChat: (id: string) => req<{ ok: boolean }>(`/api/chats/${id}`, { method: 'DELETE' }),

  addMessage: (chatId: string, payload: { content: string; role?: string; speakerName?: string; images?: string[] }) =>
    req<Message>(`/api/chats/${chatId}/messages`, { method: 'POST', body: JSON.stringify(payload) }),
  updateMessage: (id: string, payload: { content?: string; activeSwipeIdx?: number }) =>
    req<Message>(`/api/messages/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteMessage: (id: string) =>
    req<{ ok: boolean; deletedMedia?: boolean }>(`/api/messages/${id}`, { method: 'DELETE' }),
  deleteSwipe: (messageId: string, swipeIdx: number) =>
    req<{ ok: boolean; deletedMessage?: boolean; deletedMedia?: boolean; message?: Message }>(
      `/api/messages/${messageId}/swipes/${swipeIdx}`,
      { method: 'DELETE' },
    ),
  branchChat: (chatId: string, messageId: string, title?: string) =>
    req<ChatSummary>(`/api/chats/${chatId}/branch`, {
      method: 'POST',
      body: JSON.stringify({ messageId, title }),
    }),

  lorebooks: () => req<LorebookSummary[]>('/api/lorebooks'),
  profilesBundle: () =>
    req<{
      profiles: ModelProfile[];
      presets: Preset[];
      personas: Persona[];
      config: Record<string, any>;
      secrets: Record<string, boolean>;
      secretSlots: Record<string, Array<{ id: string; label: string; active: boolean }>>;
    }>('/api/profiles'),
  createProfile: (payload: Record<string, unknown>) =>
    req<ModelProfile>('/api/profiles', { method: 'POST', body: JSON.stringify(payload) }),
  updateProfile: (id: string, payload: Record<string, unknown>) =>
    req<ModelProfile>(`/api/profiles/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  activateProfile: (id: string) => req<ModelProfile>(`/api/profiles/${id}/activate`, { method: 'POST' }),
  testProfile: (payload: { profileId?: string; baseUrl?: string; apiKey?: string; secretKeyName?: string }) =>
    req<{ ok: boolean; status?: number; latencyMs: number; models: string[]; error?: string }>('/api/profiles/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePreset: (id: string, payload: Record<string, unknown>) =>
    req<Preset>(`/api/presets/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  setSecret: (key: string, value: string) =>
    req<{ ok: boolean; secrets: Record<string, boolean> }>('/api/secrets', {
      method: 'POST',
      body: JSON.stringify({ key, value }),
    }),
  addSecretEntry: (slot: string, label: string, value: string) =>
    req<{ ok: boolean }>('/api/secrets/entry', {
      method: 'POST',
      body: JSON.stringify({ slot, label, value }),
    }),
  activateSecretEntry: (slot: string, id: string) =>
    req<{ ok: boolean }>(`/api/secrets/${encodeURIComponent(slot)}/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
    }),
  deleteSecretEntry: (slot: string, id: string) =>
    req<{ ok: boolean }>(`/api/secrets/${encodeURIComponent(slot)}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  setConfig: (key: string, value: Record<string, unknown>) =>
    req<{ key: string; value: unknown }>(`/api/config/${key}`, {
      method: 'PATCH',
      body: JSON.stringify(value),
    }),
  importSillyTavern: (sourceDir?: string) =>
    req<{ ok: boolean; stats: Record<string, unknown> }>('/api/import/sillytavern', {
      method: 'POST',
      body: JSON.stringify({ sourceDir }),
    }),
  setLanPin: (pin: string | null) =>
    req<{ ok: boolean; pinEnabled: boolean }>('/api/auth/pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),
  authStatus: () => req<{ pinEnabled: boolean }>('/api/auth/status'),

  gpuStatus: () => req<GpuStatus>('/api/gpu/status'),
  gpuLoadLlm: (key: string, vision = false) =>
    req<{ ok: boolean; status: string; key: string; activeProfile?: ModelProfile }>('/api/gpu/llm', {
      method: 'POST',
      body: JSON.stringify({ key, vision }),
    }),
  gpuLoadMedia: (key: string) =>
    req<{ ok: boolean; status: string; key: string }>('/api/gpu/media', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  gpuStop: (target: 'all' | 'llm' | 'media' = 'all') =>
    req<{ ok: boolean }>('/api/gpu/stop', {
      method: 'POST',
      body: JSON.stringify({ target }),
    }),
  gpuLogs: (lines = 80) =>
    req<{ logs: string; busy: boolean; busy_label: string | null; last_error: string | null }>(`/api/gpu/logs?lines=${lines}`),
  gpuShutdown: () => req<{ ok: boolean }>('/api/gpu/shutdown', { method: 'POST' }),

  mediaList: (characterId?: string) =>
    req<any[]>(`/api/media${characterId ? `?characterId=${encodeURIComponent(characterId)}` : ''}`),
  inspectMediaEndpoint: (endpointUrl?: string) =>
    req<{
      ok: boolean;
      origin?: string;
      routes?: string[];
      autoImageRoute?: string | null;
      autoTextRoute?: string | null;
      error?: string;
    }>(`/api/media/inspect${endpointUrl ? `?endpointUrl=${encodeURIComponent(endpointUrl)}` : ''}`),
  draftScenePrompt: (
    chatId: string,
    hint = '',
    mode = 'scenario',
    useAvatarEdit = true,
    sourceMessage = '',
    signal?: AbortSignal,
    hasSheetRef = false,
  ) =>
    req<{ prompt: string; fallback?: boolean; error?: string }>('/api/media/draft-prompt', {
      method: 'POST',
      body: JSON.stringify({ chatId, hint, mode, useAvatarEdit, sourceMessage, hasSheetRef }),
      signal,
    }),
  generateMedia: (payload: {
    characterId?: string | null;
    prompt: string;
    negativePrompt?: string;
    refAssetIds?: string[];
    refPaths?: string[];
    steps?: number;
    seed?: number;
    width?: number;
    height?: number;
    kind?: 'scene' | 'sheet' | 'video';
    endpointUrl?: string;
    apiName?: string;
    attachToChatId?: string;
    regenerateMessageId?: string;
  }) =>
    req<{ ok: boolean; asset: any; message?: Message | null }>('/api/media/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface StreamHandlers {
  onContext?: (info: { matchedLore: MatchedLore[]; estimatedTokens: number; speakerName: string }) => void;
  onMeta?: (modelName: string) => void;
  onReasoning?: (chunk: string) => void;
  onToken?: (chunk: string) => void;
  onDone?: (message: Message) => void;
  onError?: (error: string) => void;
}

export async function streamGenerate(
  chatId: string,
  payload: { regenerateMessageId?: string; speakerId?: string; modelSpell?: string },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/chats/${chatId}/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    handlers.onError?.(err?.error || `HTTP ${res.status}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let currentEvent = 'message';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';

      for (const line of lines) {
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const raw = line.slice(5).trim();
          if (!raw) continue;
          try {
            const data = JSON.parse(raw);
            if (currentEvent === 'context') handlers.onContext?.(data);
            else if (currentEvent === 'meta') handlers.onMeta?.(data.modelName);
            else if (currentEvent === 'reasoning') handlers.onReasoning?.(data.text);
            else if (currentEvent === 'token') handlers.onToken?.(data.text);
            else if (currentEvent === 'done') handlers.onDone?.(data.message);
            else if (currentEvent === 'error') handlers.onError?.(data.error);
          } catch {
            // ignore partial JSON
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
