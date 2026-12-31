<script lang="ts">
  import { assetUrl, formatTime } from '../lib/markdown';
  import type { CharacterSummary, ChatSummary } from '../lib/types';

  let {
    characters = [],
    recentChats = [],
    onSelectCharacter,
    onSelectChat,
    onOpenNewGroup,
  }: {
    characters: CharacterSummary[];
    recentChats: ChatSummary[];
    onSelectCharacter: (ch: CharacterSummary) => void;
    onSelectChat: (chatId: string) => void;
    onOpenNewGroup: () => void;
  } = $props();

  type SortMode = 'chatted' | 'added' | 'az' | 'za';
  let query = $state('');
  let sortBy = $state<SortMode>('chatted');

  let dedupedRecent = $derived.by(() => {
    const seenChars = new Set<string>();
    const out: ChatSummary[] = [];
    for (const chat of recentChats) {
      if (chat.isGroup) {
        out.push(chat);
        continue;
      }
      const charId = chat.members[0]?.character?.id ?? chat.id;
      if (seenChars.has(charId)) continue;
      seenChars.add(charId);
      out.push(chat);
    }
    return out;
  });

  let filtered = $derived.by(() => {
    const base = query.trim()
      ? characters.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))
      : [...characters];

    if (sortBy === 'az') return base.sort((a, b) => a.name.localeCompare(b.name));
    if (sortBy === 'za') return base.sort((a, b) => b.name.localeCompare(a.name));
    if (sortBy === 'added') {
      return base.sort((a, b) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return tb - ta || a.name.localeCompare(b.name);
      });
    }
    return base.sort((a, b) => {
      const ta = a.lastChatAt ? new Date(a.lastChatAt).getTime() : 0;
      const tb = b.lastChatAt ? new Date(b.lastChatAt).getTime() : 0;
      return tb - ta || a.name.localeCompare(b.name);
    });
  });
</script>

<main class="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-bg px-4 sm:px-8 py-6 sm:py-8">
  <div class="max-w-[1280px] mx-auto space-y-8">
    <!-- Recent Chats -->
    {#if recentChats.length > 0}
      <section class="space-y-3">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-medium text-text-sec">Continue chatting</h2>
          <button
            type="button"
            onclick={onOpenNewGroup}
            class="h-8 px-3 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text hover:bg-raised transition-colors"
          >
            + New group chat
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {#each dedupedRecent.slice(0, 8) as chat (chat.id)}
            {@const primary = chat.members[0]?.character}
            <button
              type="button"
              onclick={() => onSelectChat(chat.id)}
              class="flex items-center gap-3 p-2.5 rounded-xl bg-card border border-hairline hover:bg-raised transition-colors text-left"
            >
              {#if primary?.avatarPath}
                <img
                  src={assetUrl(primary.chatAvatarPath || primary.avatarPath)}
                  alt={primary.name}
                  loading="lazy"
                  class="w-12 h-14 rounded-lg object-cover object-[50%_18%] bg-bg border border-[#292b30] shrink-0"
                />
              {:else}
                <div class="w-12 h-14 rounded-lg bg-bg border border-[#292b30] flex items-center justify-center text-sm text-text-sec shrink-0">
                  {(primary?.name || chat.title).slice(0, 1).toUpperCase()}
                </div>
              {/if}
              <div class="min-w-0 flex-1 space-y-0.5">
                <div class="text-sm font-medium text-text truncate">
                  {chat.isGroup ? chat.title : (primary?.name ?? chat.title)}
                </div>
                <div class="text-[11.5px] font-mono text-text-muted truncate">
                  {formatTime(chat.updatedAt)}
                </div>
              </div>
            </button>
          {/each}
        </div>
      </section>
    {/if}

    <!-- Characters Grid -->
    <section class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-medium text-text-sec">Characters</h2>
          <span class="text-xs font-mono text-text-muted">{filtered.length}</span>
        </div>

        <div class="flex items-center gap-2 w-full sm:w-auto">
          <input
            type="text"
            bind:value={query}
            placeholder="Search characters"
            class="flex-1 sm:w-64 h-9 px-3 bg-card border border-hairline rounded-lg text-xs text-text placeholder:text-text-muted outline-none focus:border-text-muted"
          />
          <select
            bind:value={sortBy}
            aria-label="Sort characters"
            class="h-9 px-2.5 bg-card border border-hairline rounded-lg text-xs text-text-sec outline-none cursor-pointer"
          >
            <option value="chatted" class="bg-card text-text">Chatted</option>
            <option value="added" class="bg-card text-text">Added</option>
            <option value="az" class="bg-card text-text">A–Z</option>
            <option value="za" class="bg-card text-text">Z–A</option>
          </select>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
        {#each filtered as ch (ch.id)}
          <button
            type="button"
            onclick={() => onSelectCharacter(ch)}
            class="group rounded-xl bg-card border border-hairline overflow-hidden text-left hover:border-text-muted transition-colors flex flex-col"
          >
            <div class="aspect-[3/4] w-full bg-deep overflow-hidden relative">
              {#if ch.avatarPath}
                <img
                  src={assetUrl(ch.avatarPath)}
                  alt={ch.name}
                  loading="lazy"
                  class="w-full h-full object-cover object-[50%_18%]"
                />
              {:else}
                <div class="w-full h-full flex items-center justify-center text-2xl font-medium text-text-muted">
                  {ch.name.slice(0, 1).toUpperCase()}
                </div>
              {/if}
              <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-deep/90 to-transparent"></div>
              <div class="absolute inset-x-0 bottom-0 p-2.5">
                <div class="text-[13px] font-medium text-text truncate">{ch.name}</div>
              </div>
            </div>
          </button>
        {/each}
      </div>
    </section>
  </div>
</main>
