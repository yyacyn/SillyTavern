<script lang="ts">
  import { assetUrl, renderProse } from '../lib/markdown';
  import type { CharacterSummary, ChatDetail, ChatViewMode, MediaAsset } from '../lib/types';
  import MessageItem from './MessageItem.svelte';

  let {
    chat = null,
    activeCharacter = null,
    gallery = [],
    viewMode = 'studio',
    chatLoading = false,
    isGenerating = false,
    regeneratingMessageId = null,
    streamingText = '',
    streamingModel = '',
    streamingSpeaker = '',
    estimatedTokens = 0,
    contextSize = 16384,
    onChangeViewMode,
    onSend,
    onStop,
    onEditMessage,
    onDeleteMessage,
    onSwipeMessage,
    onRegenerateMessage,
    onBranchMessage,
    onTriggerGroupSpeaker,
    onToggleMuteMember,
    onSetCharacterAvatar,
    onNewChat,
    onOpenImagine,
  }: {
    chat: ChatDetail | null;
    activeCharacter: CharacterSummary | null;
    gallery: MediaAsset[];
    viewMode: ChatViewMode;
    chatLoading?: boolean;
    isGenerating: boolean;
    regeneratingMessageId?: string | null;
    streamingText: string;
    streamingModel: string;
    streamingSpeaker: string;
    estimatedTokens: number;
    contextSize: number;
    onChangeViewMode: (m: ChatViewMode) => void;
    onSend: (text: string, images: string[]) => void;
    onStop: () => void;
    onEditMessage: (msgId: string, content: string) => void;
    onDeleteMessage: (msgId: string) => void;
    onSwipeMessage: (msgId: string, nextIdx: number) => void;
    onRegenerateMessage: (msgId: string) => void;
    onBranchMessage: (msgId: string) => void;
    onTriggerGroupSpeaker: (characterId: string) => void;
    onToggleMuteMember: (characterId: string) => void;
    onSetCharacterAvatar: (filePath: string) => void;
    onNewChat: () => void;
    onOpenImagine?: (hint?: string) => void;
  } = $props();

  let inputText = $state('');
  let attachedImages = $state<string[]>([]);
  let externalUrlOpen = $state(false);
  let externalUrlInput = $state('');
  let viewMenuOpen = $state(false);
  let splitGalleryIdx = $state(-1); // -1 = character default avatar
  let splitPickerOpen = $state(false);
  let scrollEl: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();

  const VIEW_OPTIONS: Array<{ id: ChatViewMode; label: string; desc: string }> = [
    { id: 'studio', label: 'Studio', desc: 'Chat column + side stage pane' },
    { id: 'split_character', label: 'Split character', desc: 'Full character image left, chat right' },
    { id: 'visual_novel', label: 'Visual novel', desc: 'Full stage + bottom dialogue box' },
    { id: 'story', label: 'Story', desc: 'Distraction-free book layout' },
    { id: 'compact', label: 'Compact', desc: 'Dense chat log for fast pacing' },
  ];

  // Reset split image selection when switching characters
  $effect(() => {
    void activeCharacter?.id;
    splitGalleryIdx = -1;
    splitPickerOpen = false;
  });

  // Auto-scroll to bottom on new messages or streaming tokens
  $effect(() => {
    void chat?.messages.length;
    void streamingText;
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    }
  });

  let splitImages = $derived(gallery.filter((g) => g.kind !== 'video'));
  let activeSplitPath = $derived(
    splitGalleryIdx >= 0 && splitImages[splitGalleryIdx]
      ? splitImages[splitGalleryIdx].filePath
      : (activeCharacter?.avatarPath ?? null),
  );

  let lastAssistantMsg = $derived.by(() => {
    const msgs = chat?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant') return msgs[i];
    }
    return null;
  });

  function submit() {
    const text = inputText.trim();
    if ((!text && attachedImages.length === 0) || isGenerating) return;
    if (/^\/imagine(?:\s|$)/i.test(text) && onOpenImagine) {
      const hint = text.replace(/^\/imagine\s*/i, '').trim();
      inputText = '';
      onOpenImagine(hint);
      return;
    }
    onSend(text, [...attachedImages]);
    inputText = '';
    attachedImages = [];
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files) return;
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) continue;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          attachedImages = [...attachedImages, reader.result];
        }
      };
      reader.readAsDataURL(file);
    }
  }

  function addExternalUrl() {
    const u = externalUrlInput.trim();
    if (!/^https?:\/\//i.test(u)) return;
    attachedImages = [...attachedImages, u];
    externalUrlInput = '';
    externalUrlOpen = false;
  }

  function cycleSplit(delta: number) {
    if (splitImages.length === 0) return;
    if (splitGalleryIdx === -1) {
      splitGalleryIdx = delta > 0 ? 0 : splitImages.length - 1;
    } else {
      splitGalleryIdx = (splitGalleryIdx + delta + splitImages.length) % splitImages.length;
    }
  }

  let currentViewLabel = $derived(VIEW_OPTIONS.find((v) => v.id === viewMode)?.label ?? 'Studio');
</script>

<input
  bind:this={fileInput}
  type="file"
  accept="image/*,video/mp4,video/webm"
  multiple
  class="hidden"
  onchange={(e) => handleFiles(e.currentTarget.files)}
/>

<div
  class="flex-1 min-w-0 min-h-0 flex flex-col md:flex-row relative bg-bg overflow-hidden"
  role="region"
  aria-label="Chat workspace"
  ondragover={(e) => e.preventDefault()}
  ondrop={(e) => {
    e.preventDefault();
    handleFiles(e.dataTransfer?.files ?? null);
  }}
>
  <!-- Split-Character Full-Bleed Image (top banner on mobile, wide left half on desktop, seamless fade into #1E1F22 chat) -->
  {#if viewMode === 'split_character' && activeCharacter}
    <div class="w-full h-48 sm:h-64 md:h-auto md:w-[50%] md:max-w-[760px] md:min-w-[360px] shrink-0 relative overflow-hidden select-none bg-[#1a1b1f]">
      {#if activeSplitPath}
        <img
          src={assetUrl(activeSplitPath)}
          alt={activeCharacter.name}
          class="w-full h-full object-cover object-[50%_18%]"
        />
      {/if}
      <!-- Seamless fade into chat container (#1e1f22) -->
      <div class="pointer-events-none hidden md:block absolute inset-y-0 right-0 w-44 bg-gradient-to-r from-transparent to-bg"></div>
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-28 md:h-32 bg-gradient-to-t from-bg via-bg/60 md:via-transparent to-transparent"></div>

      {#if splitPickerOpen && splitImages.length > 0}
        <div class="absolute left-3 right-3 sm:left-5 sm:right-12 bottom-14 sm:bottom-16 bg-deep/90 backdrop-blur-md border border-hairline rounded-xl p-2 flex gap-2 overflow-x-auto">
          {#each splitImages as item, idx (item.id)}
            <button
              type="button"
              onclick={() => {
                splitGalleryIdx = idx;
                splitPickerOpen = false;
              }}
              class="w-14 h-14 rounded-md overflow-hidden shrink-0 border {splitGalleryIdx === idx ? 'border-accent' : 'border-hairline'}"
            >
              <img src={assetUrl(item.filePath)} alt="" class="w-full h-full object-cover" />
            </button>
          {/each}
        </div>
      {/if}

      <div class="absolute left-3 sm:left-5 bottom-3 sm:bottom-5 flex items-center gap-1.5 bg-deep/85 backdrop-blur-md border border-hairline rounded-lg p-1 text-xs">
        <button type="button" onclick={() => cycleSplit(-1)} class="w-6 h-6 rounded-md hover:bg-raised flex items-center justify-center text-text-sec hover:text-text" title="Previous gallery image">‹</button>
        <button
          type="button"
          onclick={() => (splitPickerOpen = !splitPickerOpen)}
          class="px-2.5 h-6 rounded-md {splitPickerOpen ? 'bg-raised text-text' : 'text-text-sec hover:text-text hover:bg-raised'} transition-colors"
        >
          Gallery
        </button>
        <button
          type="button"
          onclick={() => {
            splitGalleryIdx = -1;
            splitPickerOpen = false;
          }}
          class="px-2 h-6 rounded-md text-text-sec hover:text-text hover:bg-raised transition-colors"
        >
          Reset
        </button>
        {#if splitGalleryIdx >= 0 && activeSplitPath}
          <button
            type="button"
            onclick={() => activeSplitPath && onSetCharacterAvatar(activeSplitPath)}
            class="px-2 h-6 rounded-md text-text hover:bg-raised transition-colors font-medium"
          >
            Set avatar
          </button>
        {/if}
        <button type="button" onclick={() => cycleSplit(1)} class="w-6 h-6 rounded-md hover:bg-raised flex items-center justify-center text-text-sec hover:text-text" title="Next gallery image">›</button>
      </div>
    </div>
  {/if}

  <!-- Main Chat Column -->
  <div class="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">
    <!-- Chat Header -->
    <div class="h-12 sm:h-14 shrink-0 px-3 sm:px-7 flex items-center justify-between gap-2 border-b {viewMode === 'split_character' ? 'border-transparent' : 'border-[#292b30]'} relative z-10">
      <div class="flex items-center gap-3 min-w-0 flex-1">
        <h1 class="text-[15px] sm:text-[16px] font-medium text-text truncate">
          {chat?.isGroup ? chat.title : (activeCharacter?.name ?? 'Select a character')}
        </h1>
        {#if chat && estimatedTokens > 0}
          <span class="text-xs font-mono text-text-muted truncate hidden sm:inline">
            {(estimatedTokens / 1000).toFixed(1)}k / {Math.round(contextSize / 1000)}k ctx
          </span>
        {/if}
      </div>

      <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {#if activeCharacter}
          <button
            type="button"
            onclick={onNewChat}
            class="h-8 px-2 sm:px-2.5 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text hover:bg-raised transition-colors whitespace-nowrap"
            title="Start a fresh chat"
          >
            + New<span class="hidden sm:inline"> chat</span>
          </button>
        {/if}

        {#if chat && onOpenImagine}
          <button
            type="button"
            onclick={() => onOpenImagine?.('')}
            class="h-8 px-2.5 rounded-lg bg-card border border-hairline text-xs font-mono text-text-sec hover:text-text hover:bg-raised transition-colors hidden sm:inline-flex items-center"
            title="Draft and generate a scene image into chat"
          >
            /imagine
          </button>
        {/if}

        <!-- View Switcher -->
        <div class="relative">
          <button
            type="button"
            onclick={() => (viewMenuOpen = !viewMenuOpen)}
            class="h-8 px-2 sm:px-2.5 rounded-lg bg-card border {viewMenuOpen ? 'border-accent text-text' : 'border-hairline text-text-sec hover:text-text'} text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" /></svg>
            <span class="hidden sm:inline">View:</span><span>{currentViewLabel}</span>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m6 9 6 6 6-6" /></svg>
          </button>

          {#if viewMenuOpen}
            <div class="absolute right-0 mt-1.5 w-60 bg-card border border-hairline rounded-xl p-1.5 shadow-xl z-30">
              {#each VIEW_OPTIONS as opt}
                <button
                  type="button"
                  onclick={() => {
                    onChangeViewMode(opt.id);
                    viewMenuOpen = false;
                  }}
                  class="w-full text-left px-2.5 py-2 rounded-lg transition-colors {viewMode === opt.id ? 'bg-raised border border-hairline' : 'hover:bg-bg'}"
                >
                  <div class="flex items-center justify-between">
                    <span class="text-[13px] font-medium {viewMode === opt.id ? 'text-text' : 'text-text-sec'}">{opt.label}</span>
                    {#if viewMode === opt.id}
                      <span class="w-1.5 h-1.5 rounded-full bg-accent"></span>
                    {/if}
                  </div>
                  <div class="text-[11.5px] text-text-muted">{opt.desc}</div>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>

    <!-- Group Chat Turn Bar -->
    {#if chat?.isGroup}
      <div class="px-3.5 sm:px-7 py-2 sm:py-2.5 bg-deep border-b border-[#292b30] flex items-center justify-between gap-2 sm:gap-3 flex-wrap">
        <div class="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          <span class="text-xs text-text-muted mr-0.5 sm:mr-1">Next speaker</span>
          {#each chat.members as m (m.id)}
            <div class="inline-flex items-center bg-card border border-hairline rounded-md overflow-hidden text-xs">
              <button
                type="button"
                disabled={isGenerating || m.muted}
                onclick={() => onTriggerGroupSpeaker(m.characterId)}
                class="px-2.5 py-1 hover:bg-raised transition-colors disabled:opacity-40 {m.muted ? 'line-through text-text-muted' : 'text-text'}"
                title="Trigger reply from {m.character.name}"
              >
                {m.character.name}
              </button>
              <button
                type="button"
                onclick={() => onToggleMuteMember(m.characterId)}
                class="px-1.5 py-1 border-l border-[#292b30] text-[10.5px] text-text-muted hover:text-text"
                title={m.muted ? 'Unmute' : 'Mute'}
              >
                {m.muted ? 'unmute' : 'mute'}
              </button>
            </div>
          {/each}
        </div>
        <span class="hidden sm:inline text-[11.5px] font-mono text-text-muted">Click member to speak</span>
      </div>
    {/if}

    {#if !chat}
      <div class="flex-1 flex items-center justify-center text-sm text-text-muted px-4 text-center">
        {chatLoading && activeCharacter ? `Loading ${activeCharacter.name}…` : 'Pick a character or group chat from the sidebar to begin.'}
      </div>
    {:else if viewMode === 'visual_novel'}
      <!-- Visual Novel Mode -->
      <div class="flex-1 min-h-0 flex flex-col justify-between items-center p-3 sm:p-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-hidden relative bg-gradient-to-b from-[#23252b] via-bg to-[#141518]">
        <div class="flex-1 min-h-0 flex items-center justify-center w-full max-w-xl py-1 sm:py-2">
          {#if activeSplitPath}
            <img src={assetUrl(activeSplitPath)} alt={activeCharacter?.name ?? ''} class="max-h-full rounded-xl border border-hairline object-contain" />
          {/if}
        </div>

        <div class="w-full max-w-4xl bg-[#1b1c20]/95 backdrop-blur-md border border-hairline rounded-2xl px-4 py-3.5 sm:px-6 sm:py-5 space-y-3 sm:space-y-3.5 shrink-0">
          {#if isGenerating}
            <div class="flex items-center gap-3 text-xs font-mono text-text-muted">
              <span class="text-sm font-sans font-medium text-text">{streamingSpeaker || activeCharacter?.name}</span>
              {#if streamingModel}<span>{streamingModel}</span>{/if}
            </div>
            <div class="text-[13.5px] sm:text-[15.5px] leading-[1.55] sm:leading-[1.65] text-text max-h-40 overflow-y-auto">
              {@html renderProse(streamingText || '...')}
            </div>
          {:else if lastAssistantMsg}
            {@const sw = lastAssistantMsg.swipes[lastAssistantMsg.activeSwipeIdx] ?? lastAssistantMsg.swipes[0]}
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-3">
                <span class="text-[15px] font-medium text-text">{lastAssistantMsg.speakerName}</span>
                {#if sw?.modelName}
                  <span class="text-xs font-mono text-text-muted">{sw.modelName}</span>
                {/if}
              </div>
              <div class="flex items-center gap-3 text-xs font-mono text-text-sec">
                <button type="button" onclick={() => onSwipeMessage(lastAssistantMsg.id, (lastAssistantMsg.activeSwipeIdx - 1 + lastAssistantMsg.swipes.length) % lastAssistantMsg.swipes.length)} class="hover:text-text">‹</button>
                <span>{lastAssistantMsg.activeSwipeIdx + 1} / {lastAssistantMsg.swipes.length}</span>
                <button type="button" onclick={() => onRegenerateMessage(lastAssistantMsg.id)} class="hover:text-text">›</button>
              </div>
            </div>
            <div class="text-[13.5px] sm:text-[15.5px] leading-[1.55] sm:leading-[1.65] text-text max-h-40 overflow-y-auto">
              {@html renderProse(sw?.content ?? '')}
            </div>
          {/if}

          <div class="flex items-center gap-2 bg-bg border border-hairline rounded-lg px-3 py-1.5">
            <input
              type="text"
              bind:value={inputText}
              onkeydown={handleKeydown}
              placeholder="Reply to {activeCharacter?.name ?? 'chat'}"
              class="flex-1 bg-transparent text-sm text-text placeholder:text-text-muted outline-none"
            />
            {#if isGenerating}
              <button type="button" onclick={onStop} class="px-3.5 py-1.5 rounded-md bg-danger/20 border border-danger text-danger text-xs font-medium">Stop</button>
            {:else}
              <button type="button" onclick={submit} class="px-3.5 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:brightness-110">Send</button>
            {/if}
          </div>
        </div>
      </div>
    {:else}
      <!-- Scrollable Message List (Studio, Split Character, Story, Compact) -->
      <div bind:this={scrollEl} class="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-6 py-4 sm:py-7" style="-webkit-overflow-scrolling: touch;">
        <div class="mx-auto {viewMode === 'story' ? 'max-w-[680px] space-y-6' : viewMode === 'compact' ? 'max-w-[740px] space-y-3' : 'max-w-[720px] space-y-7'}">
          {#if viewMode === 'story'}
            <h2 class="text-2xl font-medium text-text pb-2">{chat.title}</h2>
          {/if}

          {#each chat.messages as msg (msg.id)}
            {@const speakerChar = chat.members.find((m) => m.characterId === msg.speakerId)?.character ?? activeCharacter}
            {@const isRegenThis = isGenerating && regeneratingMessageId === msg.id}
            <MessageItem
              message={msg}
              avatarPath={speakerChar?.chatAvatarPath || speakerChar?.avatarPath}
              {viewMode}
              isLastAssistant={lastAssistantMsg?.id === msg.id}
              isStreaming={isRegenThis}
              streamingContent={isRegenThis ? streamingText : ''}
              streamingModel={isRegenThis ? streamingModel : ''}
              onEdit={onEditMessage}
              onDelete={onDeleteMessage}
              onSwipe={onSwipeMessage}
              onRegenerate={onRegenerateMessage}
              onBranch={onBranchMessage}
            />
          {/each}

          <!-- Live Streaming Draft (only for NEW replies, never duplicates during swipe/regenerate) -->
          {#if isGenerating && !regeneratingMessageId}
            {@const draftAvatar = activeCharacter?.chatAvatarPath || activeCharacter?.avatarPath}
            <div class="flex items-start gap-2.5 sm:gap-4">
              {#if viewMode !== 'story' && viewMode !== 'compact' && viewMode !== 'split_character'}
                {#if draftAvatar}
                  <img src={assetUrl(draftAvatar)} alt={streamingSpeaker || activeCharacter?.name || 'Assistant'} class="w-14 h-[72px] sm:w-20 sm:h-24 rounded-xl object-cover object-[50%_15%] bg-card border border-hairline shrink-0 mt-0.5" />
                {:else}
                  <div class="w-14 h-[72px] sm:w-20 sm:h-24 rounded-xl bg-card border border-hairline flex items-center justify-center text-base font-medium text-text shrink-0 mt-0.5">
                    {(streamingSpeaker || activeCharacter?.name || 'A').slice(0, 1).toUpperCase()}
                  </div>
                {/if}
              {/if}
              <div class="flex-1 min-w-0 space-y-2.5">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="text-[13px] sm:text-sm font-medium text-text">{streamingSpeaker || activeCharacter?.name || 'Assistant'}</span>
                  <span class="text-xs font-mono text-live">streaming</span>
                  {#if streamingModel}
                    <span class="text-xs font-mono text-text-muted truncate">{streamingModel}</span>
                  {/if}
                </div>
                <div class="{viewMode === 'compact' ? 'text-[12.5px] sm:text-[13.5px] leading-[1.48] sm:leading-[1.52]' : 'text-[13.5px] sm:text-[15px] leading-[1.58] sm:leading-[1.64]'} text-text">
                  {@html renderProse(streamingText || '…')}
                </div>
              </div>
            </div>
          {/if}
        </div>
      </div>

      <!-- Composer -->
      <div class="px-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-5 pt-2 shrink-0">
        <div class="mx-auto {viewMode === 'story' ? 'max-w-[680px]' : 'max-w-[720px]'} bg-card border border-hairline rounded-xl p-2.5 sm:p-3 space-y-2.5">
          {#if attachedImages.length > 0}
            <div class="flex flex-wrap gap-2">
              {#each attachedImages as img, i}
                <div class="relative">
                  {#if /\.(mp4|webm)(\?|$)/i.test(img) || img.startsWith('data:video/')}
                    <div class="w-14 h-14 rounded-lg bg-bg border border-hairline flex items-center justify-center text-[10px] font-mono text-text-sec">VIDEO</div>
                  {:else}
                    <img src={img} alt="Attached" class="w-14 h-14 rounded-lg object-cover border border-hairline" />
                  {/if}
                  <button
                    type="button"
                    onclick={() => (attachedImages = attachedImages.filter((_, idx) => idx !== i))}
                    class="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-deep border border-hairline text-[10px] flex items-center justify-center text-text"
                  >
                    ✕
                  </button>
                </div>
              {/each}
            </div>
          {/if}

          {#if externalUrlOpen}
            <div class="flex items-center gap-2">
              <input
                type="url"
                bind:value={externalUrlInput}
                onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addExternalUrl())}
                placeholder="Paste external image or video URL (https://...)"
                class="flex-1 h-8 px-2.5 bg-bg border border-hairline rounded-lg text-xs font-mono text-text placeholder:text-text-muted outline-none focus:border-text-muted"
              />
              <button type="button" onclick={addExternalUrl} class="h-8 px-3 rounded-lg bg-raised border border-hairline text-xs text-text hover:bg-bg">Add</button>
            </div>
          {/if}

          <textarea
            bind:value={inputText}
            onkeydown={handleKeydown}
            rows="2"
            placeholder={viewMode === 'story' ? 'Continue the story' : `Message ${chat.isGroup ? chat.title : (activeCharacter?.name ?? '')}`}
            class="w-full resize-none bg-transparent text-sm text-text placeholder:text-text-muted outline-none leading-relaxed"
          ></textarea>

          <div class="flex items-center justify-between gap-2 pt-1 border-t border-[#292b30]">
            <div class="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                type="button"
                onclick={() => fileInput?.click()}
                class="inline-flex items-center gap-1.5 text-xs text-text-sec hover:text-text transition-colors py-1"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                <span>Attach<span class="hidden sm:inline"> media</span></span>
              </button>
              <button
                type="button"
                onclick={() => (externalUrlOpen = !externalUrlOpen)}
                class="inline-flex items-center gap-1 text-xs {externalUrlOpen ? 'text-text' : 'text-text-sec hover:text-text'} transition-colors py-1"
              >
                <span class="hidden sm:inline">+ Media</span> URL
              </button>
              {#if onOpenImagine}
                <button
                  type="button"
                  onclick={() => onOpenImagine?.(inputText.replace(/^\/imagine\s*/i, '').trim())}
                  class="inline-flex items-center gap-1 text-xs text-text-sec hover:text-text transition-colors py-1"
                  title="Generate a scene image with review modal"
                >
                  Scene
                </button>
              {/if}
            </div>

            {#if isGenerating}
              <button
                type="button"
                onclick={onStop}
                class="px-4 py-1.5 rounded-lg bg-danger/15 border border-danger text-danger text-[13px] font-medium hover:bg-danger/25 transition-colors"
              >
                Stop
              </button>
            {:else}
              <button
                type="button"
                onclick={submit}
                class="px-4 py-1.5 rounded-lg bg-accent text-white text-[13px] font-medium hover:brightness-110 transition-all"
              >
                {viewMode === 'story' ? 'Continue' : 'Send'}
              </button>
            {/if}
          </div>
        </div>
      </div>
    {/if}
  </div>
</div>
