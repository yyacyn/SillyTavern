<script lang="ts">
  import { api } from '../lib/api';
  import type { GpuStatus, ModelProfile } from '../lib/types';

  let {
    activeSection = 'home',
    profiles = [],
    activeProfile = null,
    colabGatewayUrl = '',
    gpuStatus = null,
    sidebarOpen = true,
    inspectorOpen = true,
    onSelectSection,
    onOpenGpuDrawer,
    onActivateProfile,
    onSelectModel,
    onToggleSidebar,
    onToggleInspector,
  }: {
    activeSection: 'home' | 'chat' | 'studio' | 'profiles';
    profiles: ModelProfile[];
    activeProfile: ModelProfile | null;
    colabGatewayUrl?: string;
    gpuStatus: GpuStatus | null;
    sidebarOpen: boolean;
    inspectorOpen: boolean;
    onSelectSection: (s: 'home' | 'chat' | 'studio' | 'profiles') => void;
    onOpenGpuDrawer: () => void;
    onActivateProfile: (id: string) => void;
    onSelectModel: (profileId: string, modelId: string) => void;
    onToggleSidebar: () => void;
    onToggleInspector: () => void;
  } = $props();

  let menuOpen = $state(false);
  let testing = $state(false);
  let testResult = $state<{ ok: boolean; latencyMs: number; error?: string; count: number } | null>(null);
  let fetchedModels = $state<string[]>([]);
  let modelFilter = $state('');

  const isColabProfile = (p: ModelProfile | null) => {
    if (!p) return Boolean(gpuStatus?.online);
    if (p.providerType === 'colab' || Boolean(p.colabModelKey)) return true;
    const gw = colabGatewayUrl.trim().replace(/\/+$/, '');
    const bu = (p.baseUrl || '').trim().replace(/\/+$/, '');
    return Boolean(gw && bu && bu.startsWith(gw));
  };

  let activeIsColab = $derived(isColabProfile(activeProfile));

  let gpuPillVram = $derived(
    activeIsColab && gpuStatus?.online && gpuStatus.gpu?.total_mb
      ? `${gpuStatus.gpu.name.replace(/^NVIDIA\s+/i, '')} · ${(gpuStatus.gpu.used_mb / 1024).toFixed(1)}/${(gpuStatus.gpu.total_mb / 1024).toFixed(1)} GB`
      : null,
  );

  let activeModelLabel = $derived(
    activeIsColab
      ? (gpuStatus?.online
          ? (gpuStatus.busy ? 'Loading…' : (gpuStatus.llm || gpuStatus.media || 'Idle'))
          : (activeProfile?.colabModelKey || activeProfile?.modelId || activeProfile?.name || 'Colab offline'))
      : (activeProfile?.modelId || activeProfile?.name || 'No profile'),
  );

  let pillDotClass = $derived.by(() => {
    if (activeIsColab) {
      return gpuStatus?.online ? (gpuStatus.busy ? 'bg-accent' : 'bg-live') : 'bg-text-muted';
    }
    if (testResult) return testResult.ok ? 'bg-live' : 'bg-danger';
    return activeProfile?.baseUrl ? 'bg-accent' : 'bg-text-muted';
  });

  let filteredModels = $derived(
    modelFilter.trim()
      ? fetchedModels.filter((m) => m.toLowerCase().includes(modelFilter.trim().toLowerCase()))
      : fetchedModels,
  );

  $effect(() => {
    void activeProfile?.id;
    testResult = null;
    fetchedModels = [];
    modelFilter = '';
  });

  function handlePillClick() {
    if (activeIsColab) {
      menuOpen = false;
      onOpenGpuDrawer();
    } else {
      menuOpen = !menuOpen;
    }
  }

  async function runTest() {
    if (!activeProfile) return;
    testing = true;
    testResult = null;
    try {
      const res = await api.testProfile({ profileId: activeProfile.id });
      testResult = { ok: res.ok, latencyMs: res.latencyMs, error: res.error, count: res.models.length };
      if (res.ok) fetchedModels = res.models;
    } catch (e: any) {
      testResult = { ok: false, latencyMs: 0, error: e?.message ?? 'Test failed', count: 0 };
    } finally {
      testing = false;
    }
  }
</script>

<header class="h-14 shrink-0 bg-deep border-b border-hairline px-2 sm:px-5 flex items-center justify-between gap-1.5 sm:gap-2 select-none z-20">
  <div class="flex items-center gap-1.5 sm:gap-5 shrink-0 min-w-0">
    <div class="flex items-center gap-1 sm:gap-3 shrink-0">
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
        class="flex items-center gap-2 px-1 h-8 hover:opacity-90 transition-opacity shrink-0"
        title="Home"
        aria-label="Home"
      >
        <span class="w-2.5 h-2.5 sm:w-2 sm:h-2 rounded-[2px] bg-accent shrink-0"></span>
        <span class="text-[15px] font-semibold tracking-tight text-text hidden md:inline">SillierTavern</span>
      </button>
    </div>

    <nav class="flex items-center gap-0.5 sm:gap-1 bg-bg border border-[#292b30] rounded-lg p-0.5 sm:p-1 shrink-0">
      <button
        type="button"
        onclick={() => onSelectSection('chat')}
        aria-label="Chat"
        title="Chat"
        class="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 sm:py-1 rounded-md text-xs sm:text-[13px] transition-colors {activeSection === 'chat' ? 'bg-raised text-text font-medium' : 'text-text-sec hover:text-text'}"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        <span class="hidden sm:inline">Chat</span>
      </button>
      <button
        type="button"
        onclick={() => onSelectSection('studio')}
        aria-label="Image Studio"
        title="Image Studio"
        class="flex items-center gap-1.5 px-2 sm:px-3 py-1.5 sm:py-1 rounded-md text-xs sm:text-[13px] transition-colors {activeSection === 'studio' ? 'bg-raised text-text font-medium' : 'text-text-sec hover:text-text'}"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" />
        </svg>
        <span class="hidden sm:inline">Image Studio</span>
      </button>
    </nav>
  </div>

  <div class="flex items-center gap-1 sm:gap-4 min-w-0 justify-end">
    <div class="relative min-w-0">
      <button
        type="button"
        onclick={handlePillClick}
        class="flex items-center gap-1.5 sm:gap-2 bg-card border {menuOpen ? 'border-accent' : 'border-hairline'} rounded-lg px-2 sm:px-3 py-1.5 text-xs font-mono hover:bg-raised transition-colors max-w-[130px] sm:max-w-[280px] w-full tabular-nums"
        title={activeIsColab ? 'Open Colab GPU Controller' : 'Switch model or test connection'}
      >
        <span class="w-1.5 h-1.5 rounded-full shrink-0 {pillDotClass}"></span>
        {#if gpuPillVram}
          <span class="text-text-sec hidden md:inline shrink-0">{gpuPillVram}</span>
        {:else if activeIsColab && gpuStatus?.online}
          <span class="text-text-sec hidden md:inline shrink-0">Colab</span>
        {/if}
        <span class="text-text font-medium truncate">{activeModelLabel}</span>
      </button>

      {#if menuOpen && !activeIsColab}
        <button
          type="button"
          aria-label="Close model menu"
          onclick={() => (menuOpen = false)}
          class="fixed inset-0 z-30 cursor-default"
        ></button>
        <div class="fixed sm:absolute right-2.5 sm:right-0 top-[calc(3.5rem+env(safe-area-inset-top))] sm:top-auto sm:mt-2 w-[calc(100vw-20px)] sm:w-80 max-w-80 max-h-[calc(100dvh-4.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain bg-card border border-hairline rounded-xl p-3 shadow-2xl z-40 space-y-3 text-xs">
          {#if activeProfile}
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-medium text-text truncate">{activeProfile.name}</span>
                <button
                  type="button"
                  disabled={testing}
                  onclick={runTest}
                  class="h-7 px-2.5 rounded-md bg-raised border border-hairline text-[11.5px] text-text hover:bg-bg disabled:opacity-50 shrink-0"
                >
                  {testing ? 'Testing…' : 'Test & fetch'}
                </button>
              </div>
              <div class="text-[11px] font-mono text-text-muted truncate">{activeProfile.baseUrl || activeProfile.providerType}</div>
              {#if testResult}
                <div class="text-[11px] font-mono {testResult.ok ? 'text-live' : 'text-danger'} break-words">
                  {#if testResult.ok}
                    OK · {testResult.latencyMs} ms · {testResult.count} models
                  {:else}
                    {testResult.error || 'Connection failed'}
                  {/if}
                </div>
              {/if}
            </div>

            {#if fetchedModels.length > 0}
              <div class="space-y-1.5 pt-2 border-t border-[#292b30]">
                <input
                  type="text"
                  bind:value={modelFilter}
                  placeholder="Filter {fetchedModels.length} models…"
                  class="w-full h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-[11.5px] text-text outline-none focus:border-text-muted"
                />
                <div class="max-h-44 overflow-y-auto space-y-0.5">
                  {#each filteredModels.slice(0, 120) as modelId (modelId)}
                    <button
                      type="button"
                      onclick={() => {
                        onSelectModel(activeProfile.id, modelId);
                        menuOpen = false;
                      }}
                      class="w-full text-left px-2 py-1.5 rounded-md font-mono text-[11px] truncate transition-colors {activeProfile.modelId === modelId ? 'bg-raised text-text border border-hairline' : 'text-text-sec hover:bg-bg hover:text-text'}"
                    >
                      {modelId}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}
          {/if}

          <div class="space-y-1 pt-2 border-t border-[#292b30]">
            <div class="text-[11px] text-text-muted px-1">Switch profile</div>
            <div class="max-h-36 overflow-y-auto space-y-0.5">
              {#each profiles as p (p.id)}
                <button
                  type="button"
                  onclick={() => {
                    onActivateProfile(p.id);
                    if (isColabProfile(p)) menuOpen = false;
                  }}
                  class="w-full px-2 py-1.5 rounded-md flex items-center justify-between gap-2 text-left transition-colors {p.isActive ? 'bg-raised text-text font-medium' : 'text-text-sec hover:bg-bg hover:text-text'}"
                >
                  <span class="truncate">{p.name}</span>
                  <span class="text-[10.5px] font-mono text-text-muted shrink-0">
                    {isColabProfile(p) ? 'colab' : (p.isActive ? 'active' : '')}
                  </span>
                </button>
              {/each}
            </div>
          </div>

          <div class="pt-2 border-t border-[#292b30] flex items-center justify-between gap-2">
            {#if gpuStatus?.configured || gpuStatus?.online}
              <button
                type="button"
                onclick={() => {
                  menuOpen = false;
                  onOpenGpuDrawer();
                }}
                class="text-[11.5px] text-text-sec hover:text-text"
              >
                Colab GPU drawer
              </button>
            {:else}
              <span></span>
            {/if}
            <button
              type="button"
              onclick={() => {
                menuOpen = false;
                onSelectSection('profiles');
              }}
              class="text-[11.5px] text-accent hover:underline"
            >
              Manage connections
            </button>
          </div>
        </div>
      {/if}
    </div>

    <button
      type="button"
      onclick={() => onSelectSection('profiles')}
      class="text-[13px] hidden sm:inline shrink-0 transition-colors {activeSection === 'profiles' ? 'text-text font-medium' : 'text-text-sec hover:text-text'}"
    >
      Profiles
    </button>

    <button
      type="button"
      onclick={() => onSelectSection('profiles')}
      class="sm:hidden w-8 h-8 rounded-md shrink-0 flex items-center justify-center transition-colors {activeSection === 'profiles' ? 'text-text bg-raised' : 'text-text-muted hover:text-text hover:bg-raised'}"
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
        class="w-8 h-8 sm:w-7 sm:h-7 rounded-md shrink-0 flex items-center justify-center transition-colors {inspectorOpen ? 'text-text bg-raised' : 'text-text-muted hover:text-text hover:bg-raised'}"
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
