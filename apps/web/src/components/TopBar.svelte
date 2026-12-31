<script lang="ts">
  import type { ModelProfile } from '../lib/types';

  let {
    activeSection = 'chat',
    activeProfile = null,
    sidebarOpen = true,
    inspectorOpen = true,
    onSelectSection,
    onToggleSidebar,
    onToggleInspector,
  }: {
    activeSection: 'chat' | 'studio' | 'profiles';
    activeProfile: ModelProfile | null;
    sidebarOpen: boolean;
    inspectorOpen: boolean;
    onSelectSection: (s: 'chat' | 'studio' | 'profiles') => void;
    onToggleSidebar: () => void;
    onToggleInspector: () => void;
  } = $props();
</script>

<header class="h-14 shrink-0 bg-deep border-b border-hairline px-5 flex items-center justify-between select-none z-20">
  <div class="flex items-center gap-5">
    <div class="flex items-center gap-3">
      <button
        type="button"
        onclick={onToggleSidebar}
        class="w-7 h-7 rounded-md flex items-center justify-center text-text-muted hover:text-text hover:bg-raised transition-colors"
        title="Toggle sidebar"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="9" y1="4" x2="9" y2="20" />
        </svg>
      </button>
      <div class="flex items-center gap-2">
        <span class="w-2 h-2 rounded-[2px] bg-accent"></span>
        <span class="text-[15px] font-semibold tracking-tight text-text">SillierTavern</span>
      </div>
    </div>

    <nav class="flex items-center gap-1 bg-bg border border-[#292b30] rounded-lg p-1">
      <button
        type="button"
        onclick={() => onSelectSection('chat')}
        class="flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] transition-colors {activeSection === 'chat' ? 'bg-raised text-text font-medium' : 'text-text-sec hover:text-text'}"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        Chat
      </button>
      <button
        type="button"
        onclick={() => onSelectSection('studio')}
        class="flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] transition-colors {activeSection === 'studio' ? 'bg-raised text-text font-medium' : 'text-text-sec hover:text-text'}"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" />
        </svg>
        Image Studio
      </button>
    </nav>
  </div>

  <div class="flex items-center gap-4">
    <button
      type="button"
      onclick={() => onSelectSection('profiles')}
      class="flex items-center gap-2 bg-card border border-hairline rounded-lg px-3 py-1.5 text-xs font-mono hover:bg-raised transition-colors"
      title="Active LLM profile & GPU"
    >
      <span class="w-1.5 h-1.5 rounded-full {activeProfile?.baseUrl ? 'bg-live' : 'bg-text-muted'}"></span>
      <span class="text-text-sec">{activeProfile?.providerType === 'colab' ? 'Colab' : activeProfile?.name ?? 'No profile'}</span>
      {#if activeProfile?.colabModelKey || activeProfile?.modelId}
        <span class="text-text font-medium">{activeProfile.colabModelKey || activeProfile.modelId}</span>
      {/if}
    </button>

    <button
      type="button"
      onclick={() => onSelectSection('profiles')}
      class="text-[13px] transition-colors {activeSection === 'profiles' ? 'text-text font-medium' : 'text-text-sec hover:text-text'}"
    >
      Profiles
    </button>

    {#if activeSection === 'chat'}
      <button
        type="button"
        onclick={onToggleInspector}
        class="w-7 h-7 rounded-md flex items-center justify-center transition-colors {inspectorOpen ? 'text-text bg-raised' : 'text-text-muted hover:text-text hover:bg-raised'}"
        title="Toggle Stage & Inspector"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="15" y1="4" x2="15" y2="20" />
        </svg>
      </button>
    {/if}
  </div>
</header>
