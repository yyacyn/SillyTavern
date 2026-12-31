<script lang="ts">
  import { api } from '../lib/api';
  import { assetUrl } from '../lib/markdown';
  import type { CharacterSummary, MediaAsset, Message } from '../lib/types';

  const DEFAULT_NEGATIVE =
    'lowres, bad anatomy, bad hands, text, error, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry, unrealistic, bad face';

  const MODES = [
    { id: 'now', label: 'Last message' },
    { id: 'scenario', label: 'Whole scene' },
    { id: 'character', label: 'Character' },
    { id: 'face', label: 'Face portrait' },
    { id: 'background', label: 'Background' },
  ] as const;

  let {
    open = false,
    chatId = null,
    character = null,
    gallery = [],
    initialHint = '',
    initialMode = 'scenario',
    sourceMessage = '',
    initialPrompt = '',
    regenerateMessageId = null,
    originImagePath = null,
    mediaEndpointUrl = '',
    colabEndpointUrl = '',
    onClose,
    onGenerated,
  }: {
    open: boolean;
    chatId: string | null;
    character: CharacterSummary | null;
    gallery: MediaAsset[];
    initialHint?: string;
    initialMode?: (typeof MODES)[number]['id'];
    sourceMessage?: string;
    initialPrompt?: string;
    regenerateMessageId?: string | null;
    originImagePath?: string | null;
    mediaEndpointUrl?: string;
    colabEndpointUrl?: string;
    onClose: () => void;
    onGenerated: (message: Message | null, asset: MediaAsset) => void;
  } = $props();

  let mode = $state<(typeof MODES)[number]['id']>('scenario');
  let prompt = $state('');
  let negativePrompt = $state(DEFAULT_NEGATIVE);
  let showNeg = $state(false);
  let drafting = $state(false);
  let draftAbort: AbortController | null = null;
  let draftIsFallback = $state(false);
  let generating = $state(false);
  let errorMsg = $state('');
  let steps = $state(4);
  let seed = $state(-1);
  let endpointChoice = $state<'default' | 'colab'>('default');

  let useAvatarRef = $state(true);
  let useOriginRef = $state(false);
  let selectedRefIds = $state<string[]>([]);
  let lastOpenKey = $state('');

  let imageGallery = $derived(
    gallery.filter(
      (g) => g.kind !== 'video' && !g.mimeType?.startsWith('video/') && !/\.(mp4|webm)(\?|$)/i.test(g.filePath),
    ),
  );
  let hasRefs = $derived(
    Boolean((useOriginRef && originImagePath) || (useAvatarRef && character?.avatarPath) || selectedRefIds.length > 0),
  );

  let hasSheetRef = $derived(
    selectedRefIds.some((id) => gallery.some((g) => g.id === id && g.kind === 'sheet')),
  );

  async function draft(nextMode = mode) {
    if (!chatId) return;
    if (drafting && draftAbort) {
      draftAbort.abort();
      return;
    }
    drafting = true;
    errorMsg = '';
    draftAbort = new AbortController();
    try {
      const res = await api.draftScenePrompt(
        chatId,
        initialHint,
        nextMode,
        hasRefs,
        nextMode === 'now' ? sourceMessage : '',
        draftAbort.signal,
        hasSheetRef,
      );
      prompt = res.prompt;
      draftIsFallback = Boolean(res.fallback);
      if (res.error) errorMsg = res.error;
    } catch (e: any) {
      if (e?.name !== 'AbortError') errorMsg = e?.message ?? 'Failed to draft prompt';
    } finally {
      drafting = false;
      draftAbort = null;
    }
  }

  $effect(() => {
    const key = open && chatId ? `${chatId}:${regenerateMessageId ?? ''}:${initialMode}:${initialPrompt.slice(0, 40)}:${sourceMessage.slice(0, 40)}:${initialHint}` : '';
    if (key && key !== lastOpenKey) {
      lastOpenKey = key;
      errorMsg = '';
      draftIsFallback = false;
      mode = initialMode;
      prompt = initialPrompt;
      if (!mediaEndpointUrl && colabEndpointUrl) endpointChoice = 'colab';
      else endpointChoice = 'default';
      if (originImagePath) {
        useOriginRef = true;
        useAvatarRef = false;
        selectedRefIds = [];
      } else if (character?.avatarPath) {
        useOriginRef = false;
        useAvatarRef = true;
        selectedRefIds = [];
      } else {
        useOriginRef = false;
        useAvatarRef = false;
        selectedRefIds = imageGallery[0] ? [imageGallery[0].id] : [];
      }
    } else if (!open) {
      draftAbort?.abort();
      lastOpenKey = '';
    }
  });

  function toggleRef(id: string) {
    if (selectedRefIds.includes(id)) selectedRefIds = selectedRefIds.filter((x) => x !== id);
    else selectedRefIds = [...selectedRefIds, id];
  }

  function refSlotLabel(id: string): number | null {
    const idx = selectedRefIds.indexOf(id);
    if (idx < 0) return null;
    const prefix = (useOriginRef && originImagePath ? 1 : 0) + (useAvatarRef && character?.avatarPath ? 1 : 0);
    return idx + 1 + prefix;
  }

  async function handleGenerate() {
    if (!chatId || !prompt.trim()) {
      errorMsg = 'Prompt is required.';
      return;
    }
    generating = true;
    errorMsg = '';
    try {
      const refPaths: string[] = [];
      if (useOriginRef && originImagePath) refPaths.push(originImagePath);
      if (useAvatarRef && character?.avatarPath && character.avatarPath !== originImagePath) {
        refPaths.push(character.avatarPath);
      }
      const endpointUrl = endpointChoice === 'colab' ? 'colab' : (mediaEndpointUrl || undefined);
      const res = await api.generateMedia({
        characterId: character?.id ?? null,
        prompt: prompt.trim(),
        negativePrompt: negativePrompt.trim(),
        refAssetIds: selectedRefIds,
        refPaths,
        steps,
        seed,
        width: 1024,
        height: 1024,
        kind: 'scene',
        endpointUrl,
        ...(regenerateMessageId ? { regenerateMessageId } : { attachToChatId: chatId }),
      });
      onGenerated(res.message ?? null, res.asset);
      onClose();
    } catch (e: any) {
      errorMsg = e?.message ?? 'Generation failed';
    } finally {
      generating = false;
    }
  }
</script>

{#if open && chatId}
  <div
    role="dialog"
    aria-label="Generate image"
    tabindex="-1"
    onkeydown={(e) => e.key === 'Escape' && !generating && onClose()}
    class="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4"
  >
    <div class="w-full max-w-xl bg-card border border-hairline rounded-2xl overflow-hidden flex flex-col max-h-[90vh]">
      <div class="px-5 py-4 border-b border-[#292b30] flex items-center justify-between shrink-0">
        <div>
          <h3 class="text-[15px] font-medium text-text">Generate image</h3>
          <p class="text-xs text-text-muted mt-0.5">
            Uses SillyTavern's prompt templates + reference image editing.
          </p>
        </div>
        <button type="button" disabled={generating} onclick={onClose} class="text-text-muted hover:text-text">✕</button>
      </div>

      <div class="p-5 overflow-y-auto space-y-4 text-xs">
        <!-- Mode selector (exact old ST modes) -->
        <div class="flex flex-wrap gap-1.5">
          {#each MODES as m (m.id)}
            <button
              type="button"
              disabled={drafting || generating}
              onclick={() => (mode = m.id)}
              class="px-2.5 py-1 rounded-md border transition-colors {mode === m.id ? 'bg-raised border-accent text-text font-medium' : 'bg-bg border-[#292b30] text-text-sec hover:text-text'}"
            >
              {m.label}
            </button>
          {/each}
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-text-sec font-medium">Prompt</span>
            <div class="flex items-center gap-2">
              {#if draftIsFallback && !drafting}
                <span class="text-[11px] text-text-muted">fallback draft</span>
              {/if}
              <button
                type="button"
                disabled={generating}
                onclick={() => draft(mode)}
                class="h-7 px-2.5 rounded-md bg-raised border border-hairline text-[11px] {drafting ? 'text-danger border-danger/50' : 'text-text'} hover:bg-bg disabled:opacity-50"
              >
                {drafting ? 'Cancel draft' : 'Draft prompt'}
              </button>
            </div>
          </div>
          <textarea
            bind:value={prompt}
            rows="4"
            placeholder={drafting ? 'Drafting image prompt from chat…' : 'Describe what to generate…'}
            class="w-full p-2.5 bg-bg border border-hairline rounded-lg text-xs text-text leading-relaxed outline-none focus:border-text-muted"
          ></textarea>
          <button type="button" onclick={() => (showNeg = !showNeg)} class="text-[11px] text-text-muted hover:text-text">
            {showNeg ? 'Hide negative prompt' : 'Negative prompt'}
          </button>
          {#if showNeg}
            <textarea
              bind:value={negativePrompt}
              rows="2"
              class="w-full p-2 bg-bg border border-hairline rounded-lg text-xs text-text-sec outline-none"
            ></textarea>
          {/if}
        </div>

        <!-- Reference Picker -->
        <div class="space-y-2">
          <span class="text-text-sec font-medium block">References (ordered)</span>
          <div class="flex gap-2 overflow-x-auto pb-1">
            {#if originImagePath}
              <button
                type="button"
                onclick={() => (useOriginRef = !useOriginRef)}
                class="relative w-16 h-20 rounded-lg overflow-hidden shrink-0 border {useOriginRef ? 'border-accent' : 'border-hairline'} bg-deep"
                title="Current generated image (origin)"
              >
                <img src={assetUrl(originImagePath)} alt="Origin" class="w-full h-full object-cover object-[50%_18%]" />
                {#if useOriginRef}
                  <span class="absolute top-1 left-1 w-5 h-5 rounded bg-accent text-white text-[11px] font-mono flex items-center justify-center">1</span>
                {/if}
                <span class="absolute inset-x-0 bottom-0 bg-deep/85 text-[10px] text-text-sec text-center py-0.5">Origin</span>
              </button>
            {/if}

            {#if character?.avatarPath}
              <button
                type="button"
                onclick={() => (useAvatarRef = !useAvatarRef)}
                class="relative w-16 h-20 rounded-lg overflow-hidden shrink-0 border {useAvatarRef ? 'border-accent' : 'border-hairline'} bg-deep"
                title="Character avatar"
              >
                <img src={assetUrl(character.avatarPath)} alt={character.name} class="w-full h-full object-cover object-[50%_18%]" />
                {#if useAvatarRef}
                  <span class="absolute top-1 left-1 w-5 h-5 rounded bg-accent text-white text-[11px] font-mono flex items-center justify-center">{useOriginRef && originImagePath ? 2 : 1}</span>
                {/if}
                <span class="absolute inset-x-0 bottom-0 bg-deep/85 text-[10px] text-text-sec text-center py-0.5">Avatar</span>
              </button>
            {/if}

            {#each imageGallery as item (item.id)}
              {@const slot = refSlotLabel(item.id)}
              <button
                type="button"
                onclick={() => toggleRef(item.id)}
                class="relative w-16 h-20 rounded-lg overflow-hidden shrink-0 border {slot ? 'border-accent' : 'border-hairline'} bg-deep"
              >
                <img src={assetUrl(item.filePath)} alt="" class="w-full h-full object-cover object-[50%_18%]" />
                {#if slot}
                  <span class="absolute top-1 left-1 w-5 h-5 rounded bg-accent text-white text-[11px] font-mono flex items-center justify-center">{slot}</span>
                {/if}
              </button>
            {/each}
          </div>
        </div>

        <!-- Endpoint / Steps / Seed -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div class="sm:col-span-1">
            <span class="text-text-sec block mb-1">Endpoint</span>
            <select
              bind:value={endpointChoice}
              class="w-full h-8 px-2 bg-bg border border-hairline rounded-md text-xs text-text outline-none"
            >
              <option value="default">{mediaEndpointUrl ? 'HF Space / default' : 'Default'}</option>
              {#if colabEndpointUrl}
                <option value="colab">Colab gateway</option>
              {/if}
            </select>
          </div>
          <div>
            <span class="text-text-sec block mb-1">Steps</span>
            <input type="number" min="1" max="40" bind:value={steps} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text outline-none" />
          </div>
          <div>
            <span class="text-text-sec block mb-1">Seed (-1 random)</span>
            <input type="number" bind:value={seed} class="w-full h-8 px-2 bg-bg border border-hairline rounded-md font-mono text-text outline-none" />
          </div>
        </div>

        {#if errorMsg}
          <div class="p-2.5 rounded-lg bg-danger/10 border border-danger/40 text-xs text-danger break-words">
            {errorMsg}
          </div>
        {/if}
      </div>

      <div class="px-5 py-3.5 border-t border-[#292b30] flex items-center justify-end gap-2 shrink-0">
        <button
          type="button"
          disabled={generating}
          onclick={onClose}
          class="h-9 px-4 rounded-lg bg-raised text-xs text-text-sec hover:text-text"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={generating || drafting}
          onclick={handleGenerate}
          class="h-9 px-4 rounded-lg bg-accent text-white text-xs font-medium hover:brightness-110 disabled:opacity-50"
        >
          {generating ? 'Generating…' : (regenerateMessageId ? 'Generate new swipe' : 'Generate and insert')}
        </button>
      </div>
    </div>
  </div>
{/if}
