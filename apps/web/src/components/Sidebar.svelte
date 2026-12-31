<script lang="ts">
  import { assetUrl } from '../lib/markdown';
  import type { CharacterSummary, ChatDetail, ChatSummary } from '../lib/types';

  let {
    characters = [],
    groupChats = [],
    activeCharacterId = null,
    activeChat = null,
    searchQuery = '',
    onSearchChange,
    onSelectCharacter,
    onSelectChat,
    onOpenNewGroup,
  }: {
    characters: CharacterSummary[];
    groupChats: ChatSummary[];
    activeCharacterId: string | null;
    activeChat: ChatDetail | null;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    onSelectCharacter: (ch: CharacterSummary) => void;
    onSelectChat: (chatId: string) => void;
    onOpenNewGroup: () => void;
  } = $props();

  let searchInput: HTMLInputElement | undefined = $state();

  export function focusSearch() {
    searchInput?.focus();
  }

  let filteredChars = $derived(
    searchQuery.trim()
      ? characters.filter((c) => c.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
      : characters,
  );
</script>

<aside class="w-64 shrink-0 bg-deep border-r border-hairline flex flex-col min-h-0 select-none">
  <div class="p-4 pb-2">
    <div class="h-9 bg-bg border border-hairline rounded-lg px-2.5 flex items-center justify-between gap-2 focus-within:border-text-muted">
      <div class="flex items-center gap-2 flex-1 min-w-0">
        <svg class="shrink-0 text-text-muted" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
        </svg>
        <input
          bind:this={searchInput}
          type="text"
          value={searchQuery}
          oninput={(e) => onSearchChange(e.currentTarget.value)}
          placeholder="Search"
          class="w-full bg-transparent text-[13px] text-text placeholder:text-text-muted outline-none"
        />
      </div>
      <kbd class="text-[11px] font-mono text-text-muted bg-raised border border-hairline rounded px-1.5 py-0.5">⌘K</kbd>
    </div>
  </div>

  <div class="flex-1 overflow-y-auto px-4 pb-6">
    <!-- Group chats -->
    <div class="pt-4 pb-2 px-2 flex items-center justify-between">
      <span class="text-xs font-medium text-text-muted">Group chats</span>
      <button
        type="button"
        onclick={onOpenNewGroup}
        class="text-xs text-text-sec hover:text-text transition-colors"
        title="New group chat"
      >
        + New
      </button>
    </div>
    <div class="space-y-1">
      {#each groupChats as gc (gc.id)}
        <button
          type="button"
          onclick={() => onSelectChat(gc.id)}
          class="w-full h-9 px-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors {activeChat?.id === gc.id ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-sec hover:bg-card hover:text-text'}"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-6 h-6 rounded-md bg-card border border-hairline flex items-center justify-center text-xs shrink-0">G</span>
            <span class="text-[13px] truncate">{gc.title}</span>
          </div>
          <span class="text-[11.5px] font-mono text-text-muted shrink-0">{gc.members.length}</span>
        </button>
      {/each}
    </div>

    <!-- Characters (clean, no tag clutter) -->
    <div class="pt-6 pb-2 px-2 flex items-center justify-between">
      <span class="text-xs font-medium text-text-muted">Characters</span>
      <span class="text-xs font-mono text-text-muted">{filteredChars.length}</span>
    </div>
    <div class="space-y-1">
      {#each filteredChars as ch (ch.id)}
        {@const isActive = activeCharacterId === ch.id && !activeChat?.isGroup}
        <button
          type="button"
          onclick={() => onSelectCharacter(ch)}
          class="w-full h-9 px-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors {isActive ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-sec hover:bg-card hover:text-text'}"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            {#if ch.avatarPath}
              <img
                src={assetUrl(ch.chatAvatarPath || ch.avatarPath)}
                alt={ch.name}
                loading="lazy"
                class="w-6 h-6 rounded-md object-cover bg-card border border-hairline shrink-0"
              />
            {:else}
              <span class="w-6 h-6 rounded-md bg-card border border-hairline flex items-center justify-center text-xs shrink-0">
                {ch.name.slice(0, 1).toUpperCase()}
              </span>
            {/if}
            <span class="text-[13px] truncate">{ch.name}</span>
          </div>
          <span class="text-[11.5px] font-mono text-text-muted shrink-0">{ch._count?.chatMembers ?? 0}</span>
        </button>

        {#if isActive && activeChat?.branches && activeChat.branches.length > 0}
          <div class="pl-7 space-y-0.5 py-0.5">
            {#each activeChat.branches as br (br.id)}
              <button
                type="button"
                onclick={() => onSelectChat(br.id)}
                class="w-full h-7 px-2 rounded-md flex items-center gap-2 text-left text-xs text-text-muted hover:text-text hover:bg-card transition-colors"
              >
                <svg class="shrink-0 text-accent" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                  <circle cx="6" cy="6" r="3" /><circle cx="18" cy="18" r="3" /><path d="M6 9v6a3 3 0 0 0 3 3h6" />
                </svg>
                <span class="truncate">{br.title}</span>
              </button>
            {/each}
          </div>
        {/if}
      {/each}
    </div>
  </div>
</aside>
