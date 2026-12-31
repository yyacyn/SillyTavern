<script lang="ts">
  import { assetUrl, formatTime, renderProse } from '../lib/markdown';
  import type { ChatViewMode, Message } from '../lib/types';

  let {
    message,
    avatarPath = null,
    viewMode = 'studio',
    isLastAssistant = false,
    isStreaming = false,
    streamingContent = '',
    streamingModel = '',
    mediaPrompts = {},
    onEdit,
    onDelete,
    onDeleteSwipe,
    onSwipe,
    onRegenerate,
    onBranch,
    onGenerateImage,
    onRegenerateImage,
  }: {
    message: Message;
    avatarPath?: string | null;
    viewMode: ChatViewMode;
    isLastAssistant?: boolean;
    isStreaming?: boolean;
    streamingContent?: string;
    streamingModel?: string;
    mediaPrompts?: Record<string, string>;
    onEdit: (msgId: string, content: string) => void;
    onDelete: (msgId: string) => void;
    onDeleteSwipe?: (msgId: string, swipeIdx: number) => void;
    onSwipe: (msgId: string, nextIdx: number) => void;
    onRegenerate: (msgId: string) => void;
    onBranch: (msgId: string) => void;
    onGenerateImage?: (msg: Message) => void;
    onRegenerateImage?: (msg: Message) => void;
  } = $props();

  let editing = $state(false);
  let draft = $state('');
  let confirmDelete = $state(false);

  let activeSwipe = $derived(message.swipes[message.activeSwipeIdx] ?? message.swipes[0]);
  let swipeCount = $derived(message.swipes.length);
  let mediaPaths = $derived.by(() => {
    try {
      return JSON.parse(activeSwipe?.mediaPathsJson || '[]') as string[];
    } catch {
      return [];
    }
  });

  const isVideoPath = (p: string) => /\.(mp4|webm)(\?|$)/i.test(p) || p.startsWith('data:video/');
  let isImageGenMessage = $derived(
    mediaPaths.length > 0 &&
      !(activeSwipe?.content ?? '').trim() &&
      (activeSwipe?.modelName === 'image-gen' || activeSwipe?.modelName === 'video-gen'),
  );

  function startEdit() {
    draft = activeSwipe?.content ?? '';
    editing = true;
  }

  function saveEdit() {
    editing = false;
    onEdit(message.id, draft);
  }
</script>

{#if viewMode === 'story'}
  <!-- Story / Document Book Layout -->
  <article class="group space-y-2 py-2 border-b border-[#292b30]/60 last:border-b-0">
    <div class="flex items-center justify-between text-xs font-mono text-text-muted">
      <div class="flex items-center gap-2.5">
        <span class="text-text-sec font-sans font-medium">{message.speakerName || (message.role === 'user' ? 'You' : 'Assistant')}</span>
        {#if activeSwipe?.modelName}
          <span>{activeSwipe.modelName}</span>
        {/if}
      </div>
      <div class="flex items-center gap-3 opacity-60 group-hover:opacity-100 transition-opacity">
        {#if message.role === 'assistant' && swipeCount > 1}
          <span class="inline-flex items-center gap-1.5">
            <button type="button" onclick={() => onSwipe(message.id, (message.activeSwipeIdx - 1 + swipeCount) % swipeCount)} class="hover:text-text">‹</button>
            <span>{message.activeSwipeIdx + 1} / {swipeCount}</span>
            <button type="button" onclick={() => onSwipe(message.id, (message.activeSwipeIdx + 1) % swipeCount)} class="hover:text-text">›</button>
          </span>
        {/if}
        <button type="button" onclick={startEdit} class="hover:text-text">Edit</button>
        <button type="button" onclick={() => (confirmDelete = !confirmDelete)} class="hover:text-danger">Delete</button>
      </div>
    </div>

    {#if confirmDelete}
      <div class="flex flex-wrap items-center justify-end gap-2 p-2 rounded-lg bg-card border border-hairline text-xs">
        <button type="button" onclick={() => (confirmDelete = false)} class="px-2.5 py-1 rounded-md bg-raised text-text-sec hover:text-text">Cancel</button>
        {#if message.role === 'assistant' && swipeCount > 1 && onDeleteSwipe}
          <button
            type="button"
            onclick={() => {
              confirmDelete = false;
              onDeleteSwipe?.(message.id, message.activeSwipeIdx);
            }}
            class="px-2.5 py-1 rounded-md bg-bg border border-danger/50 text-danger hover:bg-danger/10"
          >
            Delete swipe ({message.activeSwipeIdx + 1}/{swipeCount})
          </button>
        {/if}
        <button
          type="button"
          onclick={() => {
            confirmDelete = false;
            onDelete(message.id);
          }}
          class="px-2.5 py-1 rounded-md bg-danger text-white font-medium"
        >
          Delete message
        </button>
      </div>
    {/if}

    {#if editing}
      <div class="space-y-2">
        <textarea bind:value={draft} rows="5" class="w-full bg-card border border-hairline rounded-lg p-3 text-[15px] text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
        <div class="flex justify-end gap-2">
          <button type="button" onclick={() => (editing = false)} class="px-3 py-1.5 rounded-lg text-xs bg-raised text-text-sec hover:text-text">Cancel</button>
          <button type="button" onclick={saveEdit} class="px-3 py-1.5 rounded-lg text-xs bg-accent text-white font-medium">Save</button>
        </div>
      </div>
    {:else}
      <div class="text-[14px] sm:text-[16px] leading-[1.65] sm:leading-[1.75] {message.role === 'user' ? 'text-text-sec' : 'text-text'}">
        {@html renderProse(isStreaming ? (streamingContent || '…') : (activeSwipe?.content ?? ''))}
      </div>
    {/if}
  </article>
{:else if message.role === 'user'}
  <!-- User Message -->
  <div class="group flex flex-col items-end gap-1.5">
    {#if editing}
      <div class="w-full max-w-[540px] space-y-2">
        <textarea bind:value={draft} rows="4" class="w-full bg-raised border border-hairline rounded-xl p-3.5 text-[14.5px] text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
        <div class="flex justify-end gap-2">
          <button type="button" onclick={() => (editing = false)} class="px-3 py-1.5 rounded-lg text-xs bg-card border border-hairline text-text-sec hover:text-text">Cancel</button>
          <button type="button" onclick={saveEdit} class="px-3 py-1.5 rounded-lg text-xs bg-accent text-white font-medium">Save</button>
        </div>
      </div>
    {:else}
      <div class="max-w-[88%] sm:max-w-[520px] bg-raised border border-[#292b30] rounded-xl px-3.5 sm:px-4 {viewMode === 'compact' ? 'py-2 text-[12.5px] sm:text-[13.5px]' : 'py-2.5 sm:py-3 text-[13px] sm:text-[14.5px]'} text-text leading-[1.55] sm:leading-[1.58]">
        {#if mediaPaths.length > 0}
          <div class="flex flex-wrap gap-2 mb-2.5">
            {#each mediaPaths as mp}
              {#if isVideoPath(mp)}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video src={assetUrl(mp)} controls playsinline class="max-h-60 rounded-lg border border-hairline bg-black"></video>
              {:else}
                <img src={assetUrl(mp)} alt="Attachment" class="chat-zoomable cursor-zoom-in max-h-56 rounded-lg border border-hairline object-cover" />
              {/if}
            {/each}
          </div>
        {/if}
        {@html renderProse(activeSwipe?.content ?? '')}
      </div>
      <div class="flex items-center gap-3 text-[11.5px] text-text-muted opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity px-1">
        <button type="button" onclick={startEdit} class="inline-flex items-center gap-1 hover:text-text transition-colors">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
          Edit
        </button>
        <button type="button" onclick={() => onDelete(message.id)} class="inline-flex items-center gap-1 hover:text-danger transition-colors">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></svg>
          Delete
        </button>
      </div>
    {/if}
  </div>
{:else}
  <!-- Assistant Message (sits cleanly on #1E1F22 canvas) -->
  <div class="group flex items-start gap-2.5 sm:gap-4">
    {#if viewMode !== 'compact' && viewMode !== 'split_character'}
      {#if avatarPath}
        <img src={assetUrl(avatarPath)} alt={message.speakerName} class="w-14 h-[72px] sm:w-20 sm:h-24 rounded-xl object-cover object-[50%_15%] bg-card border border-hairline shrink-0 mt-0.5" />
      {:else}
        <div class="w-14 h-[72px] sm:w-20 sm:h-24 rounded-xl bg-card border border-hairline flex items-center justify-center text-base font-medium text-text shrink-0 mt-0.5">
          {(message.speakerName || 'A').slice(0, 1).toUpperCase()}
        </div>
      {/if}
    {/if}

    <div class="flex-1 min-w-0 space-y-2.5">
      <!-- Header: Speaker · Time · Model Provenance Stamp + Edit/Delete -->
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0 flex-wrap">
          <span class="text-[13px] sm:text-sm font-medium text-text">{message.speakerName || 'Assistant'}</span>
          {#if isStreaming}
            <span class="text-xs font-mono text-live">streaming</span>
            {#if streamingModel}
              <span class="text-xs font-mono text-text-muted truncate">{streamingModel}</span>
            {/if}
          {:else}
            <span class="text-xs font-mono text-text-muted">{formatTime(activeSwipe?.createdAt || message.createdAt)}</span>
            {#if activeSwipe?.modelName}
              <span class="text-xs font-mono text-text-muted truncate">{activeSwipe.modelName}</span>
            {/if}
          {/if}
        </div>
        <div class="flex items-center gap-2.5 text-text-muted opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
          <button type="button" onclick={startEdit} class="hover:text-text transition-colors" title="Edit message">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
          </button>
          <button type="button" onclick={() => (confirmDelete = !confirmDelete)} class="hover:text-danger transition-colors" title="Delete message">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></svg>
          </button>
        </div>
      </div>

      {#if confirmDelete}
        <div class="flex flex-wrap items-center justify-end gap-2 p-2.5 rounded-lg bg-card border border-hairline text-xs">
          <span class="text-text-muted mr-auto">Delete this response?</span>
          <button type="button" onclick={() => (confirmDelete = false)} class="px-2.5 py-1 rounded-md bg-raised text-text-sec hover:text-text">Cancel</button>
          {#if swipeCount > 1 && onDeleteSwipe}
            <button
              type="button"
              onclick={() => {
                confirmDelete = false;
                onDeleteSwipe?.(message.id, message.activeSwipeIdx);
              }}
              class="px-2.5 py-1 rounded-md bg-bg border border-danger/50 text-danger hover:bg-danger/10"
            >
              Delete swipe ({message.activeSwipeIdx + 1}/{swipeCount})
            </button>
          {/if}
          <button
            type="button"
            onclick={() => {
              confirmDelete = false;
              onDelete(message.id);
            }}
            class="px-2.5 py-1 rounded-md bg-danger text-white font-medium"
          >
            Delete message
          </button>
        </div>
      {/if}

      <!-- Content or Inline Editor -->
      {#if editing}
        <div class="space-y-2">
          <textarea bind:value={draft} rows="6" class="w-full bg-card border border-hairline rounded-lg p-3 text-[14.5px] text-text leading-relaxed outline-none focus:border-text-muted"></textarea>
          <div class="flex justify-end gap-2">
            <button type="button" onclick={() => (editing = false)} class="px-3 py-1.5 rounded-lg text-xs bg-raised text-text-sec hover:text-text">Cancel</button>
            <button type="button" onclick={saveEdit} class="px-3 py-1.5 rounded-lg text-xs bg-accent text-white font-medium">Save</button>
          </div>
        </div>
      {:else}
        {#if mediaPaths.length > 0}
          <div class="space-y-2">
            {#each mediaPaths as mp}
              <div class="space-y-1.5">
                {#if isVideoPath(mp)}
                  <!-- svelte-ignore a11y_media_has_caption -->
                  <video src={assetUrl(mp)} controls playsinline class="max-h-72 rounded-xl border border-hairline bg-black"></video>
                {:else}
                  <img src={assetUrl(mp)} alt="Scene" class="chat-zoomable cursor-zoom-in max-h-72 rounded-xl border border-hairline object-cover" />
                {/if}
                {#if mediaPrompts[mp]}
                  <details class="max-w-lg bg-card border border-[#292b30] rounded-lg text-[11px]">
                    <summary class="px-2.5 py-1.5 cursor-pointer text-text-muted hover:text-text-sec select-none">Prompt</summary>
                    <p class="px-2.5 pb-2 pt-1 border-t border-[#292b30] text-text-sec whitespace-pre-wrap leading-relaxed select-text">{mediaPrompts[mp]}</p>
                  </details>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
        <div class="{viewMode === 'compact' ? 'text-[12.5px] sm:text-[13.5px] leading-[1.48] sm:leading-[1.52]' : 'text-[13.5px] sm:text-[15px] leading-[1.58] sm:leading-[1.64]'} text-text">
          {@html renderProse(isStreaming ? (streamingContent || '…') : (activeSwipe?.content ?? ''))}
        </div>
      {/if}

      <!-- Footer: Swipe pagination + Regenerate + Branch -->
      {#if !editing && !isStreaming}
        <div class="flex items-center justify-between pt-1">
          <div class="inline-flex items-center gap-1.5 bg-card border border-[#292b30] rounded-md px-2 py-1 text-xs font-mono text-text-sec">
            <button
              type="button"
              disabled={swipeCount <= 1}
              onclick={() => onSwipe(message.id, (message.activeSwipeIdx - 1 + swipeCount) % swipeCount)}
              class="hover:text-text disabled:opacity-30 px-1.5 sm:px-0.5 py-0.5"
              title="Previous swipe"
            >
              ‹
            </button>
            <span>{message.activeSwipeIdx + 1} / {swipeCount}</span>
            <button
              type="button"
              onclick={() => {
                if (
                  (isImageGenMessage || (isLastAssistant && message.sortOrder > 0)) &&
                  message.activeSwipeIdx === swipeCount - 1
                ) {
                  if (isImageGenMessage && onRegenerateImage) onRegenerateImage(message);
                  else onRegenerate(message.id);
                } else {
                  onSwipe(message.id, (message.activeSwipeIdx + 1) % swipeCount);
                }
              }}
              class="hover:text-text px-1.5 sm:px-0.5 py-0.5"
              title={(isImageGenMessage || (isLastAssistant && message.sortOrder > 0)) && message.activeSwipeIdx === swipeCount - 1 ? 'Generate new swipe' : 'Next swipe'}
            >
              ›
            </button>
          </div>

          <div class="flex items-center gap-3 sm:gap-4 text-xs text-text-sec opacity-70 group-hover:opacity-100 transition-opacity">
            {#if onGenerateImage && (activeSwipe?.content ?? '').trim()}
              <button
                type="button"
                onclick={() => onGenerateImage?.(message)}
                class="inline-flex items-center gap-1 hover:text-text transition-colors"
                title="Generate image from this message"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>
                Image
              </button>
            {/if}
            <button
              type="button"
              onclick={() => {
                if (isImageGenMessage && onRegenerateImage) onRegenerateImage(message);
                else onRegenerate(message.id);
              }}
              class="hover:text-text transition-colors"
            >
              Regenerate
            </button>
            <button type="button" onclick={() => onBranch(message.id)} class="inline-flex items-center gap-1.5 hover:text-text transition-colors">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="6" cy="6" r="3" /><circle cx="18" cy="18" r="3" /><path d="M6 9v6a3 3 0 0 0 3 3h6" /></svg>
              Branch
            </button>
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}
