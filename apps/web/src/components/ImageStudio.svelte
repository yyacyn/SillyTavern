<script lang="ts">
  import { api } from '../lib/api';
  import { assetUrl } from '../lib/markdown';
  import type { CharacterSummary, MediaAsset } from '../lib/types';

  let {
    characters = [],
    activeCharacter = null,
    initialMode = 'scene',
    mediaEndpointUrl = '',
    colabEndpointUrl = '',
    colabMediaActive = false,
    onSetAvatar,
    onMediaChanged,
    onZoom,
    onToast,
  }: {
    characters: CharacterSummary[];
    activeCharacter: CharacterSummary | null;
    initialMode?: 'scene' | 'sheet';
    mediaEndpointUrl?: string;
    colabEndpointUrl?: string;
    colabMediaActive?: boolean;
    onSetAvatar: (filePath: string, characterId?: string) => void;
    onMediaChanged: () => void;
    onZoom?: (url: string) => void;
    onToast: (msg: string) => void;
  } = $props();

  let filterCharId = $state<string>('');
  let assets = $state<MediaAsset[]>([]);
  let loading = $state(false);
  let generating = $state(false);
  let errorMsg = $state('');

  let mode = $state<'scene' | 'sheet'>('scene');
  let mobileTab = $state<'gallery' | 'controls'>('gallery');
  let prompt = $state('');
  let negativePrompt = $state(
    'lowres, bad anatomy, bad hands, text, error, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry, unrealistic, bad face',
  );
  let showNeg = $state(false);
  let steps = $state(4);
  let seed = $state(-1);
  let width = $state(1024);
  let height = $state(1024);

  let endpointChoice = $state<'default' | 'colab' | 'custom'>('default');
  let customUrl = $state('');
  let detectedRoute = $state<{
    loading: boolean;
    autoImageRoute: string | null;
    autoTextRoute: string | null;
    error: string;
  }>({ loading: false, autoImageRoute: null, autoTextRoute: null, error: '' });

  let selectedRefIds = $state<string[]>([]);
  let includeAvatarRef = $state(false);
  let lastSeededCharId = $state<string | null>(null);
  let lastInitMode = $state<'scene' | 'sheet' | null>(null);

  const isVideo = (a: MediaAsset) =>
    a.kind === 'video' || a.mimeType?.startsWith('video/') || /\.(mp4|webm)(\?|$)/i.test(a.filePath);

  let targetCharacter = $derived(
    (filterCharId ? characters.find((c) => c.id === filterCharId) : null) ?? activeCharacter,
  );

  function buildFourPanelPrompt(ch: CharacterSummary | null): string {
    const traitSource = ch
      ? [ch.name, ch.description?.replace(/\s+/g, ' ').trim().slice(0, 750)]
          .filter(Boolean)
          .join(': ')
      : 'Describe the character face, hair, body proportions, outfit, and footwear.';
    return `Create a landscape 3:2 four-panel gray-studio character casting sheet. Clean high-end fashion lookbook / apparel catalog studio photography, soft even studio lighting, authentic natural skin texture without plastic airbrushing. Clean neutral light-gray seamless studio backdrop.
[Character Specification]
- ${traitSource}
[Four Panels Left to Right (Zero Text)]
1) Large portrait close-up (left ~34% width): chest-up three-quarter / front beauty shot highlighting facial bone structure, eyes, hair texture, and expression.
2) Full-body front view: complete head to shoes, relaxed natural stance.
3) Full-body side profile facing left: consistent height and silhouette.
4) Full-body back view: full back hair and outfit details, facing away from camera.
[Strict Constraints]
- Same person, same hairstyle, same outfit and shoes in all panels; all full-body views equal height.
- Absolutely NO text, labels, watermarks, logos, borders, or frames; no handheld props, no second person.
- Preserve the exact art style and identity of the reference image if provided.`;
  }

  function applyMode(next: 'scene' | 'sheet') {
    mode = next;
    if (next === 'sheet') {
      width = 1248;
      height = 832;
      prompt = buildFourPanelPrompt(targetCharacter);
      if (targetCharacter?.avatarPath) includeAvatarRef = true;
    } else {
      width = 1024;
      height = 1024;
    }
  }

  async function loadMedia() {
    loading = true;
    try {
      assets = await api.mediaList(filterCharId || undefined);
    } catch (e: any) {
      errorMsg = e?.message ?? 'Failed to load media';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const nextChar = activeCharacter?.id ?? '';
    if (nextChar !== lastSeededCharId) {
      lastSeededCharId = nextChar;
      if (!filterCharId && nextChar) {
        filterCharId = nextChar;
      }
      includeAvatarRef = Boolean(activeCharacter?.avatarPath);
    }
  });

  $effect(() => {
    if (initialMode !== lastInitMode) {
      lastInitMode = initialMode;
      applyMode(initialMode);
    }
  });

  $effect(() => {
    void filterCharId;
    loadMedia();
  });

  $effect(() => {
    if (!mediaEndpointUrl && colabEndpointUrl && endpointChoice === 'default') {
      endpointChoice = 'colab';
    }
  });

  function toggleRef(id: string) {
    const idx = selectedRefIds.indexOf(id);
    if (idx >= 0) {
      selectedRefIds = selectedRefIds.filter((x) => x !== id);
    } else {
      selectedRefIds = [...selectedRefIds, id];
    }
  }

  function refSlotLabel(id: string): number | null {
    const idx = selectedRefIds.indexOf(id);
    if (idx < 0) return null;
    const offset = includeAvatarRef && targetCharacter?.avatarPath ? 1 : 0;
    return idx + 1 + offset;
  }

  let totalRefs = $derived(
    selectedRefIds.length + (includeAvatarRef && targetCharacter?.avatarPath ? 1 : 0),
  );

  let activeRoute = $derived(
    totalRefs > 0 ? detectedRoute.autoImageRoute : detectedRoute.autoTextRoute,
  );

  function resolvedEndpointParam(): string | undefined {
    if (endpointChoice === 'colab') return 'colab';
    if (endpointChoice === 'custom') return customUrl.trim() || undefined;
    return mediaEndpointUrl || undefined;
  }

  $effect(() => {
    const param = resolvedEndpointParam();
    const isCustomEmpty = endpointChoice === 'custom' && !param;
    if (!param || isCustomEmpty) {
      detectedRoute = { loading: false, autoImageRoute: null, autoTextRoute: null, error: '' };
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      detectedRoute = { loading: true, autoImageRoute: null, autoTextRoute: null, error: '' };
      try {
        const info = await api.inspectMediaEndpoint(param);
        if (cancelled) return;
        detectedRoute = {
          loading: false,
          autoImageRoute: info.autoImageRoute ?? null,
          autoTextRoute: info.autoTextRoute ?? null,
          error: info.ok ? '' : (info.error ?? ''),
        };
      } catch (e: any) {
        if (cancelled) return;
        detectedRoute = {
          loading: false,
          autoImageRoute: null,
          autoTextRoute: null,
          error: e?.message ?? 'Unavailable',
        };
      }
    }, endpointChoice === 'custom' ? 350 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  async function handleGenerate() {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      errorMsg = 'Enter a prompt first.';
      return;
    }
    generating = true;
    errorMsg = '';
    try {
      const refPaths =
        includeAvatarRef && targetCharacter?.avatarPath ? [targetCharacter.avatarPath] : [];
      const res = await api.generateMedia({
        characterId: targetCharacter?.id ?? null,
        prompt: cleanPrompt,
        negativePrompt: negativePrompt.trim(),
        refAssetIds: selectedRefIds,
        refPaths,
        steps,
        seed,
        width,
        height,
        kind: mode,
        endpointUrl: resolvedEndpointParam(),
      });
      if (res.asset) {
        assets = [res.asset, ...assets];
      }
      onMediaChanged();
      onToast(mode === 'sheet' ? 'Generated 4-panel sheet' : 'Generated image');
    } catch (e: any) {
      errorMsg = e?.message ?? 'Generation failed';
    } finally {
      generating = false;
    }
  }

  async function handleDelete(asset: MediaAsset) {
    try {
      await api.deleteMedia(asset.id);
      assets = assets.filter((a) => a.id !== asset.id);
      selectedRefIds = selectedRefIds.filter((id) => id !== asset.id);
      onMediaChanged();
      onToast('Deleted asset');
    } catch (e: any) {
      onToast(e?.message ?? 'Failed to delete asset');
    }
  }
</script>

<div class="flex-1 flex flex-col md:flex-row min-h-0 min-w-0 bg-bg overflow-hidden">
  <!-- Mobile Gallery / Generate Tabs -->
  <div class="md:hidden grid grid-cols-2 gap-1 p-2 bg-deep border-b border-[#292b30] shrink-0 text-xs">
    <button
      type="button"
      onclick={() => (mobileTab = 'gallery')}
      class="py-1.5 rounded-md transition-colors {mobileTab === 'gallery' ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted'}"
    >
      Gallery ({assets.length})
    </button>
    <button
      type="button"
      onclick={() => (mobileTab = 'controls')}
      class="py-1.5 rounded-md transition-colors {mobileTab === 'controls' ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted'}"
    >
      Generate {totalRefs > 0 ? `(${totalRefs} refs)` : ''}
    </button>
  </div>

  <!-- Main Gallery Pane -->
  <div class="flex-1 flex-col min-w-0 min-h-0 {mobileTab === 'gallery' ? 'flex' : 'hidden md:flex'}">
    <div class="px-4 sm:px-6 py-3.5 border-b border-[#292b30] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
      <div class="flex items-center gap-2.5 min-w-0">
        <h2 class="text-[15px] font-medium text-text">Image studio</h2>
        <select
          bind:value={filterCharId}
          class="h-8 px-2.5 bg-card border border-hairline rounded-lg text-xs text-text outline-none focus:border-text-muted max-w-[200px]"
        >
          <option value="">All characters</option>
          {#each characters as ch (ch.id)}
            <option value={ch.id}>{ch.name}</option>
          {/each}
        </select>
        <button
          type="button"
          onclick={loadMedia}
          class="h-8 px-2.5 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text transition-colors"
        >
          Refresh
        </button>
      </div>

      <div class="flex items-center gap-2 text-xs">
        <span class="font-mono text-text-muted">{totalRefs} {totalRefs === 1 ? 'ref' : 'refs'} selected</span>
        {#if selectedRefIds.length > 0 || includeAvatarRef}
          <button
            type="button"
            onclick={() => {
              selectedRefIds = [];
              includeAvatarRef = false;
            }}
            class="h-7 px-2 rounded-md bg-raised border border-hairline text-text-sec hover:text-text"
          >
            Clear refs
          </button>
        {/if}
      </div>
    </div>

    <div class="flex-1 overflow-y-auto p-4 sm:p-6">
      {#if loading && assets.length === 0}
        <div class="h-full flex items-center justify-center text-sm text-text-muted">Loading gallery…</div>
      {:else if assets.length === 0}
        <div class="h-full flex items-center justify-center text-sm text-text-muted text-center px-6">
          No media assets yet for this filter. Generate a scene or 4-panel sheet from the panel.
        </div>
      {:else}
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {#each assets as item (item.id)}
            {@const vid = isVideo(item)}
            {@const slot = refSlotLabel(item.id)}
            {@const url = assetUrl(item.filePath)}
            <div
              class="group bg-card border {slot ? 'border-accent' : 'border-hairline'} rounded-xl overflow-hidden flex flex-col transition-colors"
            >
              <div class="relative aspect-[4/5] bg-deep overflow-hidden">
                {#if vid}
                  <!-- svelte-ignore a11y_media_has_caption -->
                  <video src={url} controls playsinline class="w-full h-full object-cover bg-black"></video>
                {:else}
                  <button
                    type="button"
                    onclick={() => toggleRef(item.id)}
                    class="w-full h-full block text-left"
                    title="Click to toggle reference slot"
                  >
                    <img
                      src={url}
                      alt={item.prompt || item.kind}
                      loading="lazy"
                      class="w-full h-full object-cover object-[50%_18%]"
                    />
                  </button>
                {/if}

                {#if slot}
                  <span
                    class="absolute top-2 left-2 min-w-6 h-6 px-1.5 rounded-md bg-accent text-white text-xs font-mono font-medium flex items-center justify-center shadow"
                  >
                    {slot}
                  </span>
                {/if}

                {#if item.kind === 'sheet'}
                  <span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-deep/85 border border-hairline text-[10.5px] font-mono text-text-sec">
                    sheet
                  </span>
                {:else if vid}
                  <span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-deep/85 border border-hairline text-[10.5px] font-mono text-text-sec">
                    video
                  </span>
                {/if}
              </div>

              <div class="p-2 flex items-center justify-between gap-1 text-[11px] border-t border-[#292b30]">
                <span class="text-text-muted truncate min-w-0">
                  {filterCharId ? item.kind : (item.character?.name || 'General')}
                </span>
                <div class="flex items-center gap-1 shrink-0">
                  {#if !vid}
                    {#if onZoom}
                      <button
                        type="button"
                        onclick={() => onZoom?.(url)}
                        class="px-1.5 py-0.5 rounded bg-bg border border-hairline text-text-sec hover:text-text"
                        title="Zoom image"
                      >
                        Zoom
                      </button>
                    {/if}
                    {#if item.characterId || targetCharacter}
                      <button
                        type="button"
                        onclick={() => onSetAvatar(item.filePath, item.characterId || targetCharacter?.id)}
                        class="px-1.5 py-0.5 rounded bg-bg border border-hairline text-text-sec hover:text-text"
                        title="Set as avatar"
                      >
                        Avatar
                      </button>
                    {/if}
                  {/if}
                  <button
                    type="button"
                    onclick={() => handleDelete(item)}
                    class="px-1.5 py-0.5 rounded bg-bg border border-hairline text-text-muted hover:text-danger hover:border-danger/50"
                    title="Delete asset"
                  >
                    ✕
                  </button>
                </div>
              </div>
              {#if item.prompt?.trim()}
                <details class="border-t border-[#292b30] text-[10.5px]">
                  <summary class="px-2 py-1 cursor-pointer text-text-muted hover:text-text-sec select-none">Prompt</summary>
                  <p class="px-2 pb-2 pt-1 text-text-sec whitespace-pre-wrap leading-relaxed max-h-28 overflow-y-auto select-text">{item.prompt}</p>
                </details>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>

  <!-- Right Controls Pane -->
  <aside class="w-full md:w-[360px] flex-1 md:flex-none shrink-0 bg-deep md:border-l border-hairline overflow-y-auto p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 {mobileTab === 'controls' ? 'block' : 'hidden md:block'}">
    <!-- Mode Toggle -->
    <div class="grid grid-cols-2 gap-1 bg-bg border border-[#292b30] rounded-lg p-1 text-xs">
      <button
        type="button"
        onclick={() => applyMode('scene')}
        class="py-1.5 rounded-md transition-colors {mode === 'scene' ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted hover:text-text'}"
      >
        Edit scene
      </button>
      <button
        type="button"
        onclick={() => applyMode('sheet')}
        class="py-1.5 rounded-md transition-colors {mode === 'sheet' ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-muted hover:text-text'}"
      >
        4-panel sheet
      </button>
    </div>

    <!-- Active Avatar Ref Toggle -->
    {#if targetCharacter?.avatarPath}
      <label class="flex items-center gap-2.5 p-2 rounded-lg bg-card border border-hairline cursor-pointer text-xs">
        <input type="checkbox" bind:checked={includeAvatarRef} class="accent-[#5865f2] shrink-0" />
        <img
          src={assetUrl(targetCharacter.avatarPath)}
          alt={targetCharacter.name}
          class="w-8 h-10 rounded object-cover object-[50%_18%] border border-hairline shrink-0"
        />
        <div class="min-w-0">
          <div class="text-text font-medium truncate">Use {targetCharacter.name} avatar as Ref #1</div>
          <div class="text-[11px] text-text-muted">Prepended before gallery selections</div>
        </div>
      </label>
    {/if}

    <!-- Prompt -->
    <div class="space-y-1.5 text-xs">
      <div class="flex items-center justify-between">
        <span class="text-text-sec font-medium">Prompt</span>
        {#if mode === 'sheet'}
          <button
            type="button"
            onclick={() => (prompt = buildFourPanelPrompt(targetCharacter))}
            class="text-[11px] text-accent hover:underline"
          >
            Refill template
          </button>
        {/if}
      </div>
      <textarea
        bind:value={prompt}
        rows={mode === 'sheet' ? 8 : 5}
        placeholder={mode === 'sheet'
          ? '4-panel studio casting sheet prompt…'
          : 'Describe the scene, pose, outfit, setting, lighting…'}
        class="w-full p-2.5 bg-bg border border-hairline rounded-lg text-xs text-text placeholder:text-text-muted leading-relaxed outline-none focus:border-text-muted"
      ></textarea>
      <button
        type="button"
        onclick={() => (showNeg = !showNeg)}
        class="text-[11px] text-text-muted hover:text-text"
      >
        {showNeg ? 'Hide negative prompt' : '+ Negative prompt'}
      </button>
      {#if showNeg}
        <textarea
          bind:value={negativePrompt}
          rows="2"
          placeholder="Things to avoid…"
          class="w-full p-2 bg-bg border border-hairline rounded-lg text-xs text-text-sec outline-none focus:border-text-muted"
        ></textarea>
      {/if}
    </div>

    <!-- Endpoint -->
    <div class="space-y-2 text-xs">
      <span class="text-text-sec font-medium block">Endpoint</span>
      <select
        bind:value={endpointChoice}
        class="w-full h-9 px-2.5 bg-bg border border-hairline rounded-lg text-xs text-text outline-none focus:border-text-muted"
      >
        <option value="default">
          {mediaEndpointUrl ? `HF Space / default (${mediaEndpointUrl.replace(/^https?:\/\//, '').slice(0, 32)})` : 'Default endpoint'}
        </option>
        {#if colabEndpointUrl}
          <option value="colab">Colab gateway {colabMediaActive ? '(media live)' : ''}</option>
        {/if}
        <option value="custom">Custom URL…</option>
      </select>
      {#if endpointChoice === 'custom'}
        <input
          type="url"
          bind:value={customUrl}
          placeholder="https://owner-space.hf.space or Gradio URL"
          class="w-full h-8 px-2.5 bg-bg border border-hairline rounded-lg text-xs font-mono text-text outline-none focus:border-text-muted"
        />
      {/if}
      <div class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-bg border border-[#292b30] text-[11px] font-mono">
        <span class="text-text-muted">Route</span>
        {#if detectedRoute.loading}
          <span class="text-text-muted">checking…</span>
        {:else if activeRoute}
          <span class="text-live">{activeRoute}</span>
        {:else if detectedRoute.error}
          <span class="text-text-muted truncate max-w-[200px]" title={detectedRoute.error}>unreachable</span>
        {:else}
          <span class="text-text-muted">none</span>
        {/if}
      </div>
    </div>

    <!-- Steps / Seed / Size -->
    <div class="space-y-3 text-xs">
      <div>
        <div class="flex justify-between mb-1">
          <span class="text-text-sec">Steps</span>
          <span class="font-mono text-text">{steps}</span>
        </div>
        <input type="range" min="1" max="40" step="1" bind:value={steps} class="w-full accent-[#5865f2]" />
      </div>

      <div class="grid grid-cols-3 gap-2">
        <div>
          <span class="text-text-sec block mb-1">Seed</span>
          <input type="number" bind:value={seed} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text outline-none" />
        </div>
        <div>
          <span class="text-text-sec block mb-1">Width</span>
          <input type="number" step="64" bind:value={width} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text outline-none" />
        </div>
        <div>
          <span class="text-text-sec block mb-1">Height</span>
          <input type="number" step="64" bind:value={height} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text outline-none" />
        </div>
      </div>
    </div>

    {#if errorMsg}
      <div class="p-2.5 rounded-lg bg-danger/10 border border-danger/40 text-xs text-danger break-words">
        {errorMsg}
      </div>
    {/if}

    <button
      type="button"
      disabled={generating}
      onclick={handleGenerate}
      class="w-full h-10 rounded-lg bg-accent text-white text-sm font-medium hover:brightness-110 disabled:opacity-50 transition-all"
    >
      {#if generating}
        Generating…
      {:else if mode === 'sheet'}
        Generate 4-panel sheet
      {:else}
        Generate scene
      {/if}
    </button>
    <p class="text-[11px] text-text-muted leading-relaxed">
      Click gallery thumbnails to assign ordered reference slots (<span class="font-mono">1, 2, 3</span> → <span class="font-mono">input_image</span>, <span class="font-mono">extra_images</span>).
    </p>
  </aside>
</div>
