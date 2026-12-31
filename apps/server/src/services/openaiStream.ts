import type { OpenAIMessage } from './promptBuilder';

export interface StreamCompletionOptions {
  baseUrl: string;
  apiKey?: string;
  providerType?: string;
  model?: string;
  messages: OpenAIMessage[];
  temperature?: number;
  topP?: number;
  minP?: number;
  topK?: number;
  repPen?: number;
  presencePen?: number;
  dryMultiplier?: number;
  reasoningEffort?: string;
  maxTokens?: number;
  stopStrings?: string[];
  extraBody?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface StreamChunkEvent {
  type: 'token' | 'reasoning' | 'meta' | 'done' | 'error';
  text?: string;
  model?: string;
  error?: string;
}

/**
 * Splits inline `<think>...</think>` blocks from streamed content when a model
 * emits thinking tags inside `delta.content` instead of `delta.reasoning_content`.
 */
export function splitThinkTags(fullText: string): { content: string; reasoning: string | null } {
  const match = fullText.match(/^\s*<think>([\s\S]*?)<\/think>\s*/i);
  if (!match) return { content: fullText, reasoning: null };
  return {
    reasoning: match[1].trim() || null,
    content: fullText.slice(match[0].length),
  };
}

export async function* streamOpenAICompletion(
  opts: StreamCompletionOptions,
): AsyncGenerator<StreamChunkEvent> {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'ngrok-skip-browser-warning': 'true',
  };
  if (opts.apiKey) {
    headers.Authorization = `Bearer ${opts.apiKey}`;
  }
  if (opts.providerType === 'openrouter' || base.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'http://127.0.0.1:3000';
    headers['X-Title'] = 'SillierTavern';
  }

  const payload: Record<string, unknown> = {
    model: opts.model || '',
    messages: opts.messages,
    stream: true,
    temperature: opts.temperature ?? 0.85,
    top_p: opts.topP ?? 0.92,
    max_tokens: opts.maxTokens ?? 1024,
  };

  if (opts.minP && opts.minP > 0) payload.min_p = opts.minP;
  if (opts.topK && opts.topK > 0) payload.top_k = opts.topK;
  if (opts.repPen && opts.repPen !== 1) payload.repetition_penalty = opts.repPen;
  if (opts.presencePen && opts.presencePen !== 0) payload.presence_penalty = opts.presencePen;
  if (opts.dryMultiplier && opts.dryMultiplier > 0) payload.dry_multiplier = opts.dryMultiplier;
  if (opts.stopStrings && opts.stopStrings.length > 0) payload.stop = opts.stopStrings;
  if (opts.reasoningEffort && opts.reasoningEffort !== 'off') {
    payload.reasoning_effort = opts.reasoningEffort === 'on' ? 'medium' : opts.reasoningEffort;
  }
  if (opts.extraBody && typeof opts.extraBody === 'object') {
    Object.assign(payload, opts.extraBody);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: opts.signal,
    });
  } catch (err: any) {
    yield { type: 'error', error: err?.message ?? 'Failed to reach LLM endpoint' };
    return;
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    yield { type: 'error', error: `HTTP ${res.status}: ${errText.slice(0, 300) || res.statusText}` };
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reportedModel = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;

        try {
          const json = JSON.parse(dataStr);
          if (!reportedModel && typeof json?.model === 'string' && json.model.trim()) {
            reportedModel = json.model.trim();
            yield { type: 'meta', model: reportedModel };
          }
          const delta = json?.choices?.[0]?.delta;
          if (!delta) continue;
          const reasoningPiece = delta.reasoning_content ?? delta.reasoning;
          if (typeof reasoningPiece === 'string' && reasoningPiece.length > 0) {
            yield { type: 'reasoning', text: reasoningPiece };
          }
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            yield { type: 'token', text: delta.content };
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  yield { type: 'done', model: reportedModel || opts.model || '' };
}
