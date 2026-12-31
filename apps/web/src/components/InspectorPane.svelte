<script lang="ts">
  import { DEFAULT_PROMPT_BLOCKS, type PromptBlock } from '@silliertavern/shared';
  import { assetUrl, renderProse } from '../lib/markdown';
  import type { CharacterSummary, ChatDetail, LorebookSummary, MatchedLore, MediaAsset, ModelProfile, Preset } from '../lib/types';

  let {
    character = null,
    chat = null,
    gallery = [],
    activeProfile = null,
    activePreset = null,
    matchedLore = [],
    lorebooks = [],
    onSaveSpell,
    onSavePreset,
    onSetAvatar,
    onSaveCharacter,
    onDeleteCharacter,
    onAddCharacterMedia,
    onStartChatWithGreeting,
    onToggleLorebookLink,
    onAutolinkLorebooks,
    onToggleLorebookGlobal,
    onOpenStudio,
    onSummarizeChat,
    onSaveChatSummary,
    onClose,
  }: {
    character: CharacterSummary | null;
    chat?: ChatDetail | null;
    gallery: MediaAsset[];
    activeProfile: ModelProfile | null;
    activePreset: Preset | null;
    matchedLore: MatchedLore[];
    lorebooks: LorebookSummary[];
    onSaveSpell: (spell: string) => void;
    onSavePreset: (patch: Record<string, unknown>) => void;
    onSetAvatar: (filePath: string) => void;
    onSaveCharacter: (patch: Record<string, string>) => void;
    onDeleteCharacter: () => void;
    onAddCharacterMedia: (payload: { url?: string; dataUrl?: string }) => void;
    onStartChatWithGreeting: (greetingIdx: number) => void;
    onToggleLorebookLink: (lorebookId: string, linked: boolean) => void;
    onAutolinkLorebooks: () => void;
    onToggleLorebookGlobal: (lorebookId: string, isGlobal: boolean) => void;
    onOpenStudio?: (mode: 'scene' | 'sheet') => void;
    onSummarizeChat?: () => Promise<string | void>;
    onSaveChatSummary?: (summary: string) => void;
    onClose?: () => void;
  } = $props();

  let activeTab = $state<'stage' | 'card' | 'ai' | 'lore'>('stage');
  let advOpen = $state(false);
  let confirmDeleteChar = $state(false);
  let selectedThumbPath = $state<string | null>(null);
  let mediaUrlInput = $state('');
  let mediaFileInput: HTMLInputElement | undefined = $state();

  // Character card editable fields
  let cName = $state('');
  let cDesc = $state('');
  let cPersonality = $state('');
  let cScenario = $state('');
  let cFirstMes = $state('');
  let cMesExample = $state('');
  let cSystemPrompt = $state('');
  let cCreatorNotes = $state('');
  let altGreetings = $state<string[]>([]);
  let editNotes = $state(false);
  let greetingsModalOpen = $state(false);
  let newGreetingDraft = $state('');
  let editingGreetingIdx = $state<number | null>(null);
  let editingGreetingText = $state('');

  let spellDraft = $state('');
  let temp = $state(0.85);
  let topP = $state(0.92);
  let minP = $state(0.05);
  let repPen = $state(1.08);
  let maxTokens = $state(1024);
  let contextSize = $state(16384);
  let reasoningEffort = $state<'off' | 'low' | 'on'>('low');
  let topK = $state(0);
  let dryMultiplier = $state(0);
  let extraBodyStr = $state('{}');
  let promptBlocks = $state<PromptBlock[]>(DEFAULT_PROMPT_BLOCKS);

  $effect(() => {
    void character?.id;
    selectedThumbPath = null;
    editNotes = false;
    confirmDeleteChar = false;
    cName = character?.name ?? '';
    cDesc = character?.description ?? '';
    cPersonality = character?.personality ?? '';
    cScenario = character?.scenario ?? '';
    cFirstMes = character?.firstMes ?? '';
    cMesExample = character?.mesExample ?? '';
    cSystemPrompt = character?.systemPrompt ?? '';
    cCreatorNotes = character?.creatorNotes ?? '';
    try {
      const extra = JSON.parse(character?.extraJson || '{}');
      altGreetings = Array.isArray(extra?.alternate_greetings)
        ? extra.alternate_greetings.map((g: unknown) => String(g ?? ''))
        : [];
    } catch {
      altGreetings = [];
    }
  });

  function saveCard(nextAltGreetings?: string[]) {
    const alts = nextAltGreetings ?? altGreetings;
    let extra: Record<string, unknown> = {};
    try {
      extra = JSON.parse(character?.extraJson || '{}');
    } catch {}
    extra.alternate_greetings = alts;
    onSaveCharacter({
      name: cName,
      description: cDesc,
      personality: cPersonality,
      scenario: cScenario,
      firstMes: cFirstMes,
      mesExample: cMesExample,
      systemPrompt: cSystemPrompt,
      creatorNotes: cCreatorNotes,
      extraJson: JSON.stringify(extra),
    });
  }

  function addAlternateGreeting() {
    const text = newGreetingDraft.trim();
    if (!text) return;
    altGreetings = [...altGreetings, text];
    newGreetingDraft = '';
    saveCard(altGreetings);
  }

  function deleteAlternateGreeting(idx: number) {
    altGreetings = altGreetings.filter((_, i) => i !== idx);
    saveCard(altGreetings);
  }

  function saveEditedGreeting(idx: number) {
    if (idx === -1) {
      cFirstMes = editingGreetingText;
    } else {
      altGreetings = altGreetings.map((g, i) => (i === idx ? editingGreetingText : g));
    }
    editingGreetingIdx = null;
    saveCard(altGreetings);
  }

  $effect(() => {
    spellDraft = activeProfile?.modelSpell ?? '';
  });

  $effect(() => {
    if (!activePreset) return;
    temp = activePreset.temperature;
    topP = activePreset.topP;
    minP = activePreset.minP;
    repPen = activePreset.repPen;
    maxTokens = activePreset.maxTokens;
    contextSize = activePreset.contextSize;
    reasoningEffort = (activePreset.reasoningEffort as 'off' | 'low' | 'on') || 'low';
    topK = activePreset.topK ?? 0;
    dryMultiplier = activePreset.dryMultiplier ?? 0;
    extraBodyStr = activePreset.extraBodyJson || '{}';
    try {
      const parsed = JSON.parse(activePreset.promptBlocksJson || '[]');
      promptBlocks = Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PROMPT_BLOCKS;
    } catch {
      promptBlocks = DEFAULT_PROMPT_BLOCKS;
    }
  });

  let stageImage = $derived(selectedThumbPath || character?.avatarPath || null);
  let chatSummaryDraft = $state('');
  let summarizing = $state(false);
  let summaryError = $state('');

  $effect(() => {
    void chat?.id;
    summaryError = '';
    try {
      const meta = JSON.parse(chat?.groupSettingsJson || '{}');
      chatSummaryDraft = typeof meta?.summary === 'string' ? meta.summary : '';
    } catch {
      chatSummaryDraft = '';
    }
  });

  async function runSummarize() {
    if (!onSummarizeChat || summarizing) return;
    summarizing = true;
    summaryError = '';
    try {
      const next = await onSummarizeChat();
      if (typeof next === 'string') chatSummaryDraft = next;
    } catch (e: any) {
      summaryError = e?.message ?? 'Failed to summarize chat';
    } finally {
      summarizing = false;
    }
  }
  const isVideo = (p: string | null) => Boolean(p && (/\.(mp4|webm)(\?|$)/i.test(p) || p.startsWith('data:video/')));

  function handleStageFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') onAddCharacterMedia({ dataUrl: reader.result });
    };
    reader.readAsDataURL(file);
  }

  function addStageUrl() {
    const u = mediaUrlInput.trim();
    if (!/^https?:\/\//i.test(u)) return;
    onAddCharacterMedia({ url: u });
    mediaUrlInput = '';
  }

  function commitPreset(extra: Record<string, unknown> = {}) {
    onSavePreset({
      temperature: temp,
      topP,
      minP,
      repPen,
      maxTokens,
      contextSize,
      reasoningEffort,
      topK,
      dryMultiplier,
      promptBlocks,
      extraBody: extraBodyStr,
      ...extra,
    });
  }

  function toggleBlock(id: string) {
    promptBlocks = promptBlocks.map((b) => (b.id === id ? { ...b, enabled: !b.enabled } : b));
    commitPreset();
  }
</script>

<input
  bind:this={mediaFileInput}
  type="file"
  accept="image/*,video/mp4,video/webm"
  class="hidden"
  onchange={(e) => handleStageFile(e.currentTarget.files)}
/>

<aside class="w-[340px] max-w-[92vw] shrink-0 bg-deep border-l border-hairline flex flex-col min-h-0 select-none pb-[env(safe-area-inset-bottom)]">
  <div class="p-3 sm:p-4 pb-2.5 sm:pb-3 flex items-center justify-between gap-1 border-b border-[#292b30]">
    <div class="flex items-center gap-1 overflow-x-auto">
      {#each [['stage', 'Stage'], ['card', 'Card'], ['ai', 'AI'], ['lore', `Lore · ${matchedLore.length}`]] as [id, label]}
        <button
          type="button"
          onclick={() => (activeTab = id as 'stage' | 'card' | 'ai' | 'lore')}
          class="px-2.5 py-1.5 rounded-md text-xs whitespace-nowrap transition-colors {activeTab === id ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted hover:text-text'}"
        >
          {label}
        </button>
      {/each}
    </div>
    {#if onClose}
      <button
        type="button"
        onclick={onClose}
        class="lg:hidden w-7 h-7 rounded-md shrink-0 flex items-center justify-center text-text-muted hover:text-text hover:bg-raised"
        aria-label="Close inspector"
      >
        ✕
      </button>
    {/if}
  </div>

  <div class="flex-1 overflow-y-auto p-4 space-y-4">
    {#if activeTab === 'stage'}
      {#if character}
        <div class="rounded-xl border border-hairline bg-card overflow-hidden relative aspect-[3/4] flex flex-col justify-end">
          {#if stageImage}
            {#if isVideo(stageImage)}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video src={assetUrl(stageImage)} controls playsinline class="absolute inset-0 w-full h-full object-cover bg-black"></video>
            {:else}
              <img src={assetUrl(stageImage)} alt={character.name} class="absolute inset-0 w-full h-full object-cover object-[50%_18%]" />
            {/if}
            <div class="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-deep/95 to-transparent"></div>
          {/if}
          <div class="relative z-10 p-4 pointer-events-none">
            <div class="text-[15px] font-medium text-text">{character.name}</div>
            <div class="text-xs font-mono text-text-sec">{gallery.length} gallery assets</div>
          </div>
        </div>

        {#if chat}
          <div class="bg-card border border-[#292b30] rounded-xl p-3 space-y-2 select-text">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-medium text-text-sec">Chat summary</span>
              <button
                type="button"
                disabled={summarizing}
                onclick={runSummarize}
                class="h-6 px-2.5 rounded-md bg-raised border border-hairline text-[11px] text-text hover:bg-bg disabled:opacity-50"
              >
                {summarizing ? 'Summarizing…' : 'Summarize'}
              </button>
            </div>
            <textarea
              bind:value={chatSummaryDraft}
              onblur={() => onSaveChatSummary?.(chatSummaryDraft)}
              rows="4"
              placeholder="Click Summarize to generate a memory summary of the whole chat (auto-injected into prompt)…"
              class="w-full p-2 bg-bg border border-hairline rounded-lg text-xs text-text-sec leading-relaxed outline-none focus:border-text-muted"
            ></textarea>
            {#if summaryError}
              <p class="text-[11px] font-mono text-danger break-words">{summaryError}</p>
            {/if}
          </div>
        {/if}

        <!-- Add external URL or upload local media to Stage / Gallery -->
        <div class="flex items-center gap-1.5">
          <input
            type="url"
            bind:value={mediaUrlInput}
            onkeydown={(e) => e.key === 'Enter' && addStageUrl()}
            placeholder="Paste image/video URL..."
            class="flex-1 h-8 px-2.5 bg-bg border border-hairline rounded-lg text-xs font-mono text-text placeholder:text-text-muted outline-none focus:border-text-muted"
          />
          <button type="button" onclick={addStageUrl} class="h-8 px-2.5 rounded-lg bg-raised border border-hairline text-xs text-text hover:bg-card">Add</button>
          <button type="button" onclick={() => mediaFileInput?.click()} class="h-8 px-2.5 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text" title="Upload local image/video">↑</button>
        </div>

        {#if gallery.length > 0}
          <div class="grid grid-cols-4 gap-2">
            {#each gallery as item (item.id)}
              <button
                type="button"
                onclick={() => (selectedThumbPath = item.filePath)}
                class="aspect-square rounded-lg overflow-hidden border {selectedThumbPath === item.filePath ? 'border-accent' : 'border-hairline'} bg-card relative"
              >
                {#if item.kind === 'video' || isVideo(item.filePath)}
                  <div class="w-full h-full flex items-center justify-center text-[10px] font-mono text-text-sec bg-bg">MP4</div>
                {:else}
                  <img src={assetUrl(item.filePath)} alt="" loading="lazy" class="w-full h-full object-cover object-[50%_18%]" />
                {/if}
              </button>
            {/each}
          </div>
        {/if}

        <div class="space-y-2">
          {#if selectedThumbPath && !isVideo(selectedThumbPath) && selectedThumbPath !== character.avatarPath}
            <button
              type="button"
              onclick={() => selectedThumbPath && onSetAvatar(selectedThumbPath)}
              class="w-full h-9 rounded-lg bg-raised border border-hairline text-xs font-medium text-text hover:bg-card transition-colors"
            >
              Set selected as avatar
            </button>
          {/if}
          {#if onOpenStudio}
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                onclick={() => onOpenStudio?.('scene')}
                class="h-9 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text hover:bg-raised transition-colors"
              >
                Open in Studio
              </button>
              <button
                type="button"
                onclick={() => onOpenStudio?.('sheet')}
                class="h-9 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text hover:bg-raised transition-colors"
              >
                4-panel sheet
              </button>
            </div>
          {/if}
          <a
            href={`/api/characters/${character.id}/export.png`}
            download
            class="w-full h-9 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text flex items-center justify-center transition-colors"
          >
            Export PNG card
          </a>
        </div>
      {:else}
        <p class="text-xs text-text-muted">No character selected.</p>
      {/if}
    {:else if activeTab === 'card'}
      {#if character}
        <div class="space-y-2.5 text-xs">
          <div class="space-y-1">
            <span class="text-text-sec">Name</span>
            <input bind:value={cName} class="w-full h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none focus:border-text-muted" />
          </div>

          <!-- Greetings button (opens modal to view all & add greetings) -->
          <button
            type="button"
            onclick={() => (greetingsModalOpen = true)}
            class="w-full h-9 px-3 rounded-lg bg-raised border border-hairline flex items-center justify-between text-xs text-text hover:bg-card transition-colors"
          >
            <span class="font-medium">Greetings ({(cFirstMes.trim() ? 1 : 0) + altGreetings.length})</span>
            <span class="text-text-sec">+ Add / View all</span>
          </button>

          <!-- Collapsible Card Info Dropdowns -->
          <details open class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium flex items-center justify-between select-none">
              <span>Creator notes</span>
            </summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30] space-y-2">
              {#if editNotes || !cCreatorNotes.trim()}
                <textarea bind:value={cCreatorNotes} rows="4" placeholder="Creator notes (supports Markdown & image/video URLs)..." class="w-full p-2 bg-bg border border-hairline rounded-lg text-text-sec leading-relaxed outline-none focus:border-text-muted"></textarea>
                {#if cCreatorNotes.trim()}
                  <button type="button" onclick={() => (editNotes = false)} class="text-[11px] text-text-sec hover:text-text">Preview media</button>
                {/if}
              {:else}
                <div class="text-xs text-text-sec leading-relaxed break-words">
                  {@html renderProse(cCreatorNotes)}
                </div>
                <button type="button" onclick={() => (editNotes = true)} class="text-[11px] text-text-muted hover:text-text">Edit notes</button>
              {/if}
            </div>
          </details>

          <details open class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium select-none">Description</summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30]">
              <textarea bind:value={cDesc} rows="6" class="w-full p-2 bg-bg border border-hairline rounded-lg text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
            </div>
          </details>

          <details class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium select-none">Personality</summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30]">
              <textarea bind:value={cPersonality} rows="3" class="w-full p-2 bg-bg border border-hairline rounded-lg text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
            </div>
          </details>

          <details class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium select-none">Scenario</summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30]">
              <textarea bind:value={cScenario} rows="3" class="w-full p-2 bg-bg border border-hairline rounded-lg text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
            </div>
          </details>

          <details class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium select-none">First message</summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30]">
              <textarea bind:value={cFirstMes} rows="4" class="w-full p-2 bg-bg border border-hairline rounded-lg text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
            </div>
          </details>

          <details class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium select-none">Example dialogue</summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30]">
              <textarea bind:value={cMesExample} rows="3" class="w-full p-2 bg-bg border border-hairline rounded-lg text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
            </div>
          </details>

          <details class="bg-card border border-[#292b30] rounded-lg">
            <summary class="px-3 py-2 cursor-pointer text-text font-medium select-none">Character system prompt</summary>
            <div class="px-3 pb-3 pt-1 border-t border-[#292b30]">
              <textarea bind:value={cSystemPrompt} rows="3" class="w-full p-2 bg-bg border border-hairline rounded-lg text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
            </div>
          </details>

          <button
            type="button"
            onclick={() => saveCard()}
            class="w-full h-9 rounded-lg bg-accent text-white font-medium hover:brightness-110"
          >
            Save character card
          </button>

          {#if confirmDeleteChar}
            <div class="flex gap-2">
              <button type="button" onclick={() => (confirmDeleteChar = false)} class="flex-1 h-9 rounded-lg bg-raised text-text-sec hover:text-text">Cancel</button>
              <button type="button" onclick={() => { confirmDeleteChar = false; onDeleteCharacter(); }} class="flex-1 h-9 rounded-lg bg-danger text-white font-medium">Confirm remove</button>
            </div>
          {:else}
            <button
              type="button"
              onclick={() => (confirmDeleteChar = true)}
              class="w-full h-9 rounded-lg bg-card border border-danger/40 text-danger hover:bg-danger/10 transition-colors"
            >
              Remove character
            </button>
          {/if}
        </div>
      {:else}
        <p class="text-xs text-text-muted">No character selected.</p>
      {/if}
    {:else if activeTab === 'ai'}
      <!-- 3-Tier Progressive Disclosure AI Config -->
      <div class="space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="font-medium text-text">Model spell</span>
          <span class="font-mono text-text-muted">{activeProfile?.colabModelKey || activeProfile?.name || 'none'}</span>
        </div>
        <textarea
          bind:value={spellDraft}
          onblur={() => onSaveSpell(spellDraft)}
          rows="4"
          placeholder="How this specific model should write and behave (independent of character card)..."
          class="w-full bg-bg border border-hairline rounded-lg p-2.5 text-xs text-text-sec leading-relaxed outline-none focus:border-text-muted"
        ></textarea>
      </div>

      <!-- 6 Core Sliders -->
      <div class="space-y-3.5 text-xs">
        <div>
          <div class="flex justify-between mb-1"><span class="text-text-sec">Temperature</span><span class="font-mono text-text">{temp.toFixed(2)}</span></div>
          <input type="range" min="0" max="2" step="0.05" bind:value={temp} onchange={() => commitPreset()} class="w-full accent-[#5865f2]" />
        </div>
        <div>
          <div class="flex justify-between mb-1"><span class="text-text-sec">Top P</span><span class="font-mono text-text">{topP.toFixed(2)}</span></div>
          <input type="range" min="0.1" max="1" step="0.01" bind:value={topP} onchange={() => commitPreset()} class="w-full accent-[#5865f2]" />
        </div>
        <div>
          <div class="flex justify-between mb-1"><span class="text-text-sec">Min P</span><span class="font-mono text-text">{minP.toFixed(2)}</span></div>
          <input type="range" min="0" max="0.5" step="0.01" bind:value={minP} onchange={() => commitPreset()} class="w-full accent-[#5865f2]" />
        </div>
        <div>
          <div class="flex justify-between mb-1"><span class="text-text-sec">Repetition penalty</span><span class="font-mono text-text">{repPen.toFixed(2)}</span></div>
          <input type="range" min="1" max="1.4" step="0.01" bind:value={repPen} onchange={() => commitPreset()} class="w-full accent-[#5865f2]" />
        </div>
        <div>
          <div class="flex justify-between mb-1"><span class="text-text-sec">Max tokens</span><span class="font-mono text-text">{maxTokens}</span></div>
          <input type="range" min="128" max="4096" step="64" bind:value={maxTokens} onchange={() => commitPreset()} class="w-full accent-[#5865f2]" />
        </div>
        <div>
          <div class="flex justify-between mb-1"><span class="text-text-sec">Context size</span><span class="font-mono text-text">{Math.round(contextSize / 1024)}k</span></div>
          <input type="range" min="4096" max="65536" step="2048" bind:value={contextSize} onchange={() => commitPreset()} class="w-full accent-[#5865f2]" />
        </div>
      </div>

      <!-- Reasoning Toggle -->
      <div class="space-y-2">
        <span class="text-xs text-text-sec">Reasoning</span>
        <div class="grid grid-cols-3 gap-1 bg-bg border border-[#292b30] rounded-lg p-1 text-xs">
          {#each ['off', 'low', 'on'] as level}
            <button
              type="button"
              onclick={() => {
                reasoningEffort = level as 'off' | 'low' | 'on';
                commitPreset();
              }}
              class="py-1 rounded-md capitalize transition-colors {reasoningEffort === level ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted hover:text-text'}"
            >
              {level}
            </button>
          {/each}
        </div>
      </div>

      <!-- Tier 2: Collapsed Advanced Drawer -->
      <button
        type="button"
        onclick={() => (advOpen = !advOpen)}
        class="w-full h-9 px-3 rounded-lg bg-card border border-hairline flex items-center justify-between text-xs text-text-sec hover:text-text transition-colors"
      >
        <span>Advanced (prompt order, DRY, JSON)</span>
        <svg class="transition-transform {advOpen ? 'rotate-180' : ''}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m6 9 6 6 6-6" /></svg>
      </button>

      {#if advOpen}
        <div class="space-y-3.5 pt-1 text-xs">
          <div class="space-y-1.5">
            <span class="text-text-sec">Prompt blocks</span>
            {#each promptBlocks as block (block.id)}
              <label class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-card border border-[#292b30] cursor-pointer">
                <span class="text-text">{block.label}</span>
                <input type="checkbox" checked={block.enabled} onchange={() => toggleBlock(block.id)} class="accent-[#5865f2]" />
              </label>
            {/each}
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div>
              <span class="text-text-sec block mb-1">Top K</span>
              <input type="number" bind:value={topK} onchange={() => commitPreset()} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text" />
            </div>
            <div>
              <span class="text-text-sec block mb-1">DRY multiplier</span>
              <input type="number" step="0.1" bind:value={dryMultiplier} onchange={() => commitPreset()} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text" />
            </div>
          </div>

          <div>
            <span class="text-text-sec block mb-1">Extra body JSON</span>
            <textarea
              bind:value={extraBodyStr}
              onblur={() => commitPreset()}
              rows="3"
              class="w-full bg-bg border border-hairline rounded-lg p-2 font-mono text-[11.5px] text-text outline-none"
            ></textarea>
          </div>
        </div>
      {/if}
    {:else}
      <!-- Lorebook Hits -->
      <div class="space-y-2">
        <div class="text-xs font-medium text-text-muted">Triggered last turn</div>
        {#if matchedLore.length === 0}
          <p class="text-xs text-text-muted">No lorebook entries triggered yet.</p>
        {:else}
          {#each matchedLore as hit (hit.id)}
            <div class="p-2.5 rounded-lg bg-card border border-[#292b30] space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-text">{hit.title}</span>
                <span class="font-mono text-[11px] text-live">{hit.position}</span>
              </div>
              <div class="text-[11px] font-mono text-text-muted">key: {hit.matchedKey} · {hit.lorebookName}</div>
            </div>
          {/each}
        {/if}
      </div>

      <div class="space-y-2 pt-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-text-muted">Lorebooks ({lorebooks.length})</span>
          {#if character}
            <button
              type="button"
              onclick={onAutolinkLorebooks}
              class="text-[11.5px] text-accent hover:underline"
              title="Match character card's world/name to lorebooks"
            >
              Auto-link
            </button>
          {/if}
        </div>
        {#each lorebooks as book (book.id)}
          {@const linked = Boolean(character?.lorebooks?.some((l) => l.lorebookId === book.id))}
          <div class="px-2.5 py-2 rounded-lg bg-card border border-[#292b30] flex items-center justify-between gap-2 text-xs">
            <label class="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
              {#if character}
                <input
                  type="checkbox"
                  checked={linked}
                  onchange={() => onToggleLorebookLink(book.id, !linked)}
                  class="accent-[#5865f2] shrink-0"
                />
              {/if}
              <span class="text-text truncate">{book.name}</span>
              <span class="font-mono text-[11px] text-text-muted shrink-0">{book._count?.entries ?? 0}</span>
            </label>
            <button
              type="button"
              onclick={() => onToggleLorebookGlobal(book.id, !book.isGlobal)}
              class="px-1.5 py-0.5 rounded text-[10.5px] font-mono shrink-0 border {book.isGlobal ? 'bg-raised border-accent text-text' : 'border-hairline text-text-muted hover:text-text'}"
              title="Apply to all characters"
            >
              {book.isGlobal ? 'global' : 'local'}
            </button>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</aside>

<!-- Greetings Modal (View all & Add alternate greetings) -->
{#if greetingsModalOpen && character}
  <div class="fixed inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center z-50 p-4 select-text">
    <div class="w-full max-w-2xl max-h-[85vh] bg-card border border-hairline rounded-2xl flex flex-col overflow-hidden">
      <div class="px-6 py-4 border-b border-[#292b30] flex items-center justify-between shrink-0">
        <div>
          <h3 class="text-base font-medium text-text">{character.name} — Greetings</h3>
          <p class="text-xs text-text-muted mt-0.5">All greetings load as swipes on new chats.</p>
        </div>
        <button type="button" onclick={() => (greetingsModalOpen = false)} class="text-text-muted hover:text-text">✕</button>
      </div>

      <div class="flex-1 overflow-y-auto p-6 space-y-4">
        <!-- Main greeting (#1) -->
        <div class="bg-bg border border-hairline rounded-xl p-4 space-y-2">
          <div class="flex items-center justify-between text-xs">
            <span class="font-mono text-text-sec">#1 · Main greeting</span>
            <div class="flex items-center gap-3">
              <button
                type="button"
                onclick={() => {
                  greetingsModalOpen = false;
                  onStartChatWithGreeting(0);
                }}
                class="text-accent hover:underline"
              >
                Start chat
              </button>
              <button
                type="button"
                onclick={() => {
                  editingGreetingIdx = -1;
                  editingGreetingText = cFirstMes;
                }}
                class="text-text-muted hover:text-text"
              >
                Edit
              </button>
            </div>
          </div>
          {#if editingGreetingIdx === -1}
            <textarea bind:value={editingGreetingText} rows="5" class="w-full p-2.5 bg-card border border-hairline rounded-lg text-xs text-text outline-none"></textarea>
            <div class="flex justify-end gap-2">
              <button type="button" onclick={() => (editingGreetingIdx = null)} class="px-3 py-1 rounded-md bg-raised text-xs text-text-sec">Cancel</button>
              <button type="button" onclick={() => saveEditedGreeting(-1)} class="px-3 py-1 rounded-md bg-accent text-white text-xs font-medium">Save</button>
            </div>
          {:else}
            <div class="text-sm text-text leading-relaxed">
              {@html renderProse(cFirstMes || '(Empty)')}
            </div>
          {/if}
        </div>

        <!-- Alternate greetings (#2..N) -->
        {#each altGreetings as g, idx}
          <div class="bg-bg border border-hairline rounded-xl p-4 space-y-2">
            <div class="flex items-center justify-between text-xs">
              <span class="font-mono text-text-muted">#{idx + 2} · Alternate</span>
              <div class="flex items-center gap-3">
                <button
                  type="button"
                  onclick={() => {
                    greetingsModalOpen = false;
                    onStartChatWithGreeting(idx + 1);
                  }}
                  class="text-accent hover:underline"
                >
                  Start chat
                </button>
                <button
                  type="button"
                  onclick={() => {
                    editingGreetingIdx = idx;
                    editingGreetingText = g;
                  }}
                  class="text-text-muted hover:text-text"
                >
                  Edit
                </button>
                <button type="button" onclick={() => deleteAlternateGreeting(idx)} class="text-text-muted hover:text-danger">
                  Delete
                </button>
              </div>
            </div>
            {#if editingGreetingIdx === idx}
              <textarea bind:value={editingGreetingText} rows="5" class="w-full p-2.5 bg-card border border-hairline rounded-lg text-xs text-text outline-none"></textarea>
              <div class="flex justify-end gap-2">
                <button type="button" onclick={() => (editingGreetingIdx = null)} class="px-3 py-1 rounded-md bg-raised text-xs text-text-sec">Cancel</button>
                <button type="button" onclick={() => saveEditedGreeting(idx)} class="px-3 py-1 rounded-md bg-accent text-white text-xs font-medium">Save</button>
              </div>
            {:else}
              <div class="text-sm text-text leading-relaxed">
                {@html renderProse(g)}
              </div>
            {/if}
          </div>
        {/each}

        <!-- Add new greeting -->
        <div class="bg-deep border border-hairline rounded-xl p-4 space-y-2.5">
          <div class="text-xs font-medium text-text">Add another greeting</div>
          <textarea
            bind:value={newGreetingDraft}
            rows="4"
            placeholder="Write a new alternate greeting (supports Markdown & image/video URLs)..."
            class="w-full p-2.5 bg-bg border border-hairline rounded-lg text-sm text-text placeholder:text-text-muted outline-none focus:border-text-muted"
          ></textarea>
          <div class="flex justify-end">
            <button type="button" onclick={addAlternateGreeting} class="h-8 px-4 rounded-lg bg-accent text-white text-xs font-medium hover:brightness-110">
              Add greeting
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}
