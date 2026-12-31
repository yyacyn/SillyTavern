<script lang="ts">
  import type { GpuStatus, ModelProfile } from '../lib/types';

  let {
    activeSection = 'home',
    activeProfile = null,
    gpuStatus = null,
    sidebarOpen = true,
    inspectorOpen = true,
    onSelectSection,
    onOpenGpuDrawer,
    onToggleSidebar,
    onToggleInspector,
  }: {
    activeSection: 'home' | 'chat' | 'studio' | 'profiles';
    activeProfile: ModelProfile | null;
    gpuStatus: GpuStatus | null;
    sidebarOpen: boolean;
    inspectorOpen: boolean;
    onSelectSection: (s: 'home' | 'chat' | 'studio' | 'profiles') => void;
    onOpenGpuDrawer: () => void;
    onToggleSidebar: () => void;
    onToggleInspector: () => void;
  } = $props();

  let gpuPillVram = $derived(
    gpuStatus?.online && gpuStatus.gpu?.total_mb
      ? `${gpuStatus.gpu.name.replace(/^NVIDIA\s+/i, '')} · ${(gpuStatus.gpu.used_mb / 1024).toFixed(1)}/${(gpuStatus.gpu.total_mb / 1024).toFixed(1)} GB`
      : null,
  );
  let activeModelLabel = $derived(
    gpuStatus?.online
      ? (gpuStatus.busy ? 'Loading…' : (gpuStatus.llm || gpuStatus.media || 'Idle'))
      : (activeProfile?.colabModelKey || activeProfile?.modelId || activeProfile?.name || 'Offline'),
  );
</script>

<header class="h-14 shrink-0 bg-deep border-b border-hairline px-2.5 sm:px-5 flex items-center justify-between gap-2 select-none z-20">
  <div class="flex items-center gap-2 sm:gap-5 min-w-0">
    <div class="flex items-center gap-1.5 sm:gap-3">
      {#if activeSection === 'chat'}
        <button
          type="button"
          onclick={onToggleSidebar}
          class="w-8 h-8 sm:w-7 sm:h-7 rounded-md flex items-center justify-center text-text-muted hover:text-text hover:bg-raised transition-colors"
          title="Toggle sidebar"
          aria-label="Toggle sidebar"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="9" y1="4" x2="9" y2="20" />
          </svg>
        </button>
      {/if}
      <button
        type="button"
        onclick={() => onSelectSection('home')}
        class="flex items-center gap-2 px-1 h-8 hover:opacity-90 transition-opacity"
        title="Home"
        aria-label="Home"
      >
        <span class="w-2.5 h-2.5 sm:w-2 sm:h-2 rounded-[2px] bg-accent shrink-0"></span>
        <span class="text-[15px] font-semibold tracking-tight text-text hidden sm:inline">SillierTavern</span>
      </button>
    </div>

    <nav class="flex items-center gap-1 bg-bg border border-[#292b30] rounded-lg p-1">
      <button
        type="button"
        onclick={() => onSelectSection('chat')}
        class="flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs sm:text-[13px] transition-colors {activeSection === 'chat' ? 'bg-raised text-text font-medium' : 'text-text-sec hover:text-text'}"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        Chat
      </button>
      <button
        type="button"
        onclick={() => onSelectSection('studio')}
        class="flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs sm:text-[13px] transition-colors {activeSection === 'studio' ? 'bg-raised text-text font-medium' : 'text-text-sec hover:text-text'}"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" />
        </svg>
        <span class="hidden sm:inline">Image</span> Studio
      </button>
    </nav>
  </div>

  <div class="flex items-center gap-2 sm:gap-4 shrink-0">
    <button
      type="button"
      onclick={onOpenGpuDrawer}
      class="flex items-center gap-2 bg-card border border-hairline rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-mono hover:bg-raised transition-colors max-w-[160px] sm:max-w-none tabular-nums"
      title="Open Colab GPU Controller"
    >
      <span class="w-1.5 h-1.5 rounded-full shrink-0 {gpuStatus?.online ? (gpuStatus.busy ? 'bg-accent' : 'bg-live') : 'bg-text-muted'}"></span>
      {#if gpuPillVram}
        <span class="text-text-sec hidden md:inline">{gpuPillVram}</span>
      {:else if gpuStatus?.online}
        <span class="text-text-sec hidden md:inline">Colab</span>
      {/if}
      <span class="text-text font-medium truncate">{activeModelLabel}</span>
    </button>

    <button
      type="button"
      onclick={() => onSelectSection('profiles')}
      class="text-[13px] hidden sm:inline transition-colors {activeSection === 'profiles' ? 'text-text font-medium' : 'text-text-sec hover:text-text'}"
    >
      Profiles
    </button>

    <button
      type="button"
      onclick={() => onSelectSection('profiles')}
      class="sm:hidden w-8 h-8 rounded-md flex items-center justify-center transition-colors {activeSection === 'profiles' ? 'text-text bg-raised' : 'text-text-muted hover:text-text hover:bg-raised'}"
      title="Profiles & API keys"
      aria-label="Profiles & API keys"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>

    {#if activeSection === 'chat'}
      <button
        type="button"
        onclick={onToggleInspector}
        class="w-8 h-8 sm:w-7 sm:h-7 rounded-md flex items-center justify-center transition-colors {inspectorOpen ? 'text-text bg-raised' : 'text-text-muted hover:text-text hover:bg-raised'}"
        title="Toggle Stage & Inspector"
        aria-label="Toggle Stage & Inspector"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="15" y1="4" x2="15" y2="20" />
        </svg>
      </button>
    {/if}
  </div>
</header>
