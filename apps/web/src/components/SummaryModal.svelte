<script lang="ts">
  import { api } from '../lib/api';
  import type { ChatDetail, ModelProfile } from '../lib/types';

  let {
    open = false,
    chat = null,
    profiles = [],
    summarySettings = {},
    onClose,
    onUpdated,
    onSettingsSaved,
  }: {
    open: boolean;
    chat: ChatDetail | null;
    profiles: ModelProfile[];
    summarySettings: Record<string, any>;
    onClose: () => void;
    onUpdated: (msg: string) => void;
    onSettingsSaved: () => void;
  } = $props();

  let summaryDraft = $state('');
  let everyN = $state(10);
  let profileId = $state('');
  let modelId = $state('');
  let summarizing = $state(false);
  let saving = $state(false);
  let errorMsg = $state('');
  let lastUsedModel = $state('');

  let wordCount = $derived(summaryDraft.trim() ? summaryDraft.trim().split(/\s+/).length : 0);
  let selectedProfile = $derived(profiles.find((p) => p.id === profileId) ?? null);

  $effect(() => {
    if (!open) return;
    errorMsg = '';
    lastUsedModel = '';
    try {
      const meta = JSON.parse(chat?.groupSettingsJson || '{}');
      summaryDraft = typeof meta?.summary === 'string' ? meta.summary : '';
    } catch {
      summaryDraft = '';
    }
    everyN = Number.isFinite(Number(summarySettings?.everyN)) ? Number(summarySettings.everyN) : 10;
    profileId = typeof summarySettings?.profileId === 'string' ? summarySettings.profileId : '';
    modelId = typeof summarySettings?.modelId === 'string' ? summarySettings.modelId : '';
  });

  async function saveAll() {
    if (!chat) return;
    saving = true;
    errorMsg = '';
    try {
      await Promise.all([
        api.updateChat(chat.id, { summary: summaryDraft }),
        api.setConfig('summary_settings', {
          everyN: Math.max(0, Math.floor(Number(everyN) || 0)),
          profileId,
          modelId: modelId.trim(),
        }),
      ]);
      onSettingsSaved();
      onUpdated('Saved summary and auto-summarize settings');
    } catch (e: any) {
      errorMsg = e?.message ?? 'Failed to save summary';
    } finally {
      saving = false;
    }
  }

  async function runSummarize() {
    if (!chat || summarizing) return;
    summarizing = true;
    errorMsg = '';
    try {
      await api.setConfig('summary_settings', {
        everyN: Math.max(0, Math.floor(Number(everyN) || 0)),
        profileId,
        modelId: modelId.trim(),
      });
      const res = await api.summarizeChat(chat.id, {
        profileId: profileId || undefined,
        modelId: modelId.trim() || undefined,
      });
      summaryDraft = res.summary;
      lastUsedModel = res.modelUsed ?? '';
      onSettingsSaved();
      onUpdated('Updated chat summary');
    } catch (e: any) {
      errorMsg = e?.message ?? 'Summarize failed';
    } finally {
      summarizing = false;
    }
  }
</script>

{#if open && chat}
  <div
    role="dialog"
    aria-label="Chat summary"
    tabindex="-1"
    onkeydown={(e) => e.key === 'Escape' && !summarizing && onClose()}
    class="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4"
  >
    <div class="w-full max-w-xl bg-card border border-hairline rounded-2xl overflow-hidden flex flex-col max-h-[90vh] shadow-2xl">
      <div class="px-5 py-4 border-b border-[#292b30] flex items-center justify-between gap-2 shrink-0">
        <div>
          <h3 class="text-[15px] font-medium text-text">Chat summary</h3>
          <p class="text-xs text-text-muted mt-0.5">
            Memory of the whole chat, injected as <code class="font-mono">[Summary: …]</code> in prompts.
          </p>
        </div>
        <button type="button" disabled={summarizing} onclick={onClose} class="text-text-muted hover:text-text">✕</button>
      </div>

      <div class="p-5 overflow-y-auto space-y-4 text-xs">
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-text-sec font-medium">Current summary</span>
            <span class="font-mono text-[11px] text-text-muted">
              {wordCount} words{lastUsedModel ? ` · ${lastUsedModel}` : ''}
            </span>
          </div>
          <textarea
            bind:value={summaryDraft}
            rows="8"
            placeholder="No summary yet. Click Summarize now to generate one from the whole chat."
            class="w-full p-3 bg-bg border border-hairline rounded-lg text-xs text-text leading-relaxed outline-none focus:border-text-muted"
          ></textarea>
        </div>

        <div class="bg-bg border border-[#292b30] rounded-xl p-3.5 space-y-3">
          <div class="text-text-sec font-medium">Auto-summarize &amp; model</div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <span class="text-[11px] text-text-muted block mb-1">Every N replies (0 = off)</span>
              <input
                type="number"
                min="0"
                max="100"
                bind:value={everyN}
                class="w-full h-9 sm:h-8 px-2.5 bg-card border border-hairline rounded-lg font-mono text-text outline-none"
              />
            </div>
            <div class="sm:col-span-2">
              <span class="text-[11px] text-text-muted block mb-1">Summarizer profile</span>
              <select
                bind:value={profileId}
                class="w-full h-9 sm:h-8 px-2 bg-card border border-hairline rounded-lg text-xs text-text outline-none"
              >
                <option value="">Active chat profile</option>
                {#each profiles as p (p.id)}
                  <option value={p.id}>{p.name} {p.modelId ? `(${p.modelId})` : ''}</option>
                {/each}
              </select>
            </div>
          </div>
          <div>
            <span class="text-[11px] text-text-muted block mb-1">Model override (optional)</span>
            <input
              type="text"
              bind:value={modelId}
              placeholder={selectedProfile?.modelId || 'Uses selected profile default model'}
              class="w-full h-9 sm:h-8 px-2.5 bg-card border border-hairline rounded-lg font-mono text-xs text-text placeholder:text-text-muted outline-none"
            />
          </div>
        </div>

        {#if errorMsg}
          <p class="p-2.5 rounded-lg bg-danger/10 border border-danger/40 text-xs font-mono text-danger break-words">{errorMsg}</p>
        {/if}
      </div>

      <div class="px-5 py-3.5 border-t border-[#292b30] flex flex-wrap items-center justify-end gap-2 shrink-0">
        <button type="button" disabled={summarizing} onclick={onClose} class="h-9 px-4 rounded-lg bg-raised text-xs text-text-sec hover:text-text">
          Close
        </button>
        <button type="button" disabled={saving || summarizing} onclick={saveAll} class="h-9 px-4 rounded-lg bg-card border border-hairline text-xs text-text hover:bg-raised disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={summarizing} onclick={runSummarize} class="h-9 px-4 rounded-lg bg-accent text-white text-xs font-medium hover:brightness-110 disabled:opacity-50">
          {summarizing ? 'Summarizing…' : 'Summarize now'}
        </button>
      </div>
    </div>
  </div>
{/if}
