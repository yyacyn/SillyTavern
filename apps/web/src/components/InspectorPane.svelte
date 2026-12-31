<script lang="ts">
  import { DEFAULT_PROMPT_BLOCKS, type PromptBlock } from '@silliertavern/shared';
  import { assetUrl } from '../lib/markdown';
  import type { CharacterSummary, LorebookSummary, MatchedLore, MediaAsset, ModelProfile, Preset } from '../lib/types';

  let {
    character = null,
    gallery = [],
    activeProfile = null,
    activePreset = null,
    matchedLore = [],
    lorebooks = [],
    onSaveSpell,
    onSavePreset,
    onSetAvatar,
  }: {
    character: CharacterSummary | null;
    gallery: MediaAsset[];
    activeProfile: ModelProfile | null;
    activePreset: Preset | null;
    matchedLore: MatchedLore[];
    lorebooks: LorebookSummary[];
    onSaveSpell: (spell: string) => void;
    onSavePreset: (patch: Record<string, unknown>) => void;
    onSetAvatar: (filePath: string) => void;
  } = $props();

  let activeTab = $state<'stage' | 'ai' | 'lore'>('stage');
  let advOpen = $state(false);
  let selectedThumbPath = $state<string | null>(null);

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
  });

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

<aside class="w-[340px] shrink-0 bg-deep border-l border-hairline flex flex-col min-h-0 select-none">
  <div class="p-4 pb-3 flex items-center gap-1 border-b border-[#292b30]">
    {#each [['stage', 'Stage'], ['ai', 'AI config'], ['lore', `Lore · ${matchedLore.length}`]] as [id, label]}
      <button
        type="button"
        onclick={() => (activeTab = id as 'stage' | 'ai' | 'lore')}
        class="px-3 py-1.5 rounded-md text-xs transition-colors {activeTab === id ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted hover:text-text'}"
      >
        {label}
      </button>
    {/each}
  </div>

  <div class="flex-1 overflow-y-auto p-4 space-y-4">
    {#if activeTab === 'stage'}
      {#if character}
        <div class="rounded-xl border border-hairline bg-card overflow-hidden relative aspect-[3/4] flex flex-col justify-end">
          {#if stageImage}
            <img src={assetUrl(stageImage)} alt={character.name} class="absolute inset-0 w-full h-full object-cover object-top" />
            <div class="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-deep/95 to-transparent"></div>
          {/if}
          <div class="relative z-10 p-4">
            <div class="text-[15px] font-medium text-text">{character.name}</div>
            <div class="text-xs font-mono text-text-sec">{gallery.length} gallery assets</div>
          </div>
        </div>

        {#if gallery.length > 0}
          <div class="grid grid-cols-4 gap-2">
            {#each gallery.slice(0, 8) as item (item.id)}
              <button
                type="button"
                onclick={() => (selectedThumbPath = item.filePath)}
                class="aspect-square rounded-lg overflow-hidden border {selectedThumbPath === item.filePath ? 'border-accent' : 'border-hairline'} bg-card"
              >
                <img src={assetUrl(item.filePath)} alt="" loading="lazy" class="w-full h-full object-cover" />
              </button>
            {/each}
          </div>
        {/if}

        <div class="space-y-2">
          {#if selectedThumbPath && selectedThumbPath !== character.avatarPath}
            <button
              type="button"
              onclick={() => selectedThumbPath && onSetAvatar(selectedThumbPath)}
              class="w-full h-9 rounded-lg bg-raised border border-hairline text-xs font-medium text-text hover:bg-card transition-colors"
            >
              Set selected as avatar
            </button>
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
        <div class="text-xs font-medium text-text-muted">Available lorebooks ({lorebooks.length})</div>
        {#each lorebooks as book (book.id)}
          <div class="px-2.5 py-2 rounded-lg bg-card border border-[#292b30] flex items-center justify-between text-xs">
            <span class="text-text truncate">{book.name}</span>
            <span class="font-mono text-text-muted">{book._count?.entries ?? 0}</span>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</aside>
