<script lang="ts">
  import { api } from '../lib/api';
  import type { GpuStatus } from '../lib/types';

  let {
    open = false,
    status = null,
    onClose,
    onStatusChange,
    onProfileActivated,
    onOpenConnections,
  }: {
    open: boolean;
    status: GpuStatus | null;
    onClose: () => void;
    onStatusChange: () => void;
    onProfileActivated: () => void;
    onOpenConnections: () => void;
  } = $props();

  let useVision = $state(false);
  let logsOpen = $state(false);
  let logsText = $state('');
  let confirmShutdown = $state(false);
  let actionError = $state('');
  let pendingKey = $state<string | null>(null);

  let usedGb = $derived(status?.gpu?.used_mb ? (status.gpu.used_mb / 1024).toFixed(1) : '0.0');
  let totalGb = $derived(status?.gpu?.total_mb ? (status.gpu.total_mb / 1024).toFixed(1) : '0.0');
  let vramPct = $derived(
    status?.gpu?.total_mb ? Math.min(100, Math.round((status.gpu.used_mb / status.gpu.total_mb) * 100)) : 0,
  );
  let gpuShortName = $derived((status?.gpu?.name ?? 'GPU').replace(/^NVIDIA\s+/i, ''));

  const FALLBACK_LLMS = [
    { key: 'wicked_tutu', description: 'Wicked-Tutu-31B-Final NSFW · 31B dense RP/ERP', vram_gb: 17.4, has_vision: false },
    { key: 'huihui_qwen4', description: 'Huihui Qwen4-35B-A3B MoE · fast · Indonesian', vram_gb: 18.9, has_vision: true },
    { key: 'gemma4_vain', description: 'Gemma-4-Vain-26B-A4B MoE · creative RP', vram_gb: 16.8, has_vision: false },
    { key: 'gemma4_blume', description: 'Gemma-4-Giftige-Blume-31B-v1 · RP merge', vram_gb: 18.7, has_vision: false },
    { key: 'glittering_inferno', description: 'Glittering-Inferno-31B NSFW · storytelling', vram_gb: 18.7, has_vision: true },
    { key: 'muse_glimmer', description: 'Muse-Glimmer-1.5-30B Uncensored · strict card', vram_gb: 18.5, has_vision: true },
  ];

  const FALLBACK_MEDIA = [
    { key: 'qwen_edit_rapid', description: 'Qwen-Image-Edit Rapid AIO NSFW v23', kind: 'image' },
    { key: 'wan22_i2v', description: 'Wan 2.2 I2V A14B Q4_K_M', kind: 'video' },
  ];

  let llms = $derived(status?.availableLlms?.length ? status.availableLlms : FALLBACK_LLMS);
  let mediaModels = $derived(status?.availableMedia?.length ? status.availableMedia : FALLBACK_MEDIA);

  async function loadLlm(key: string, hasVision = false) {
    actionError = '';
    pendingKey = key;
    try {
      await api.gpuLoadLlm(key, hasVision && useVision);
      onProfileActivated();
      onStatusChange();
    } catch (err: any) {
      actionError = err?.message ?? 'Failed to start LLM';
    } finally {
      pendingKey = null;
    }
  }

  async function loadMedia(key: string) {
    actionError = '';
    pendingKey = key;
    try {
      await api.gpuLoadMedia(key);
      onStatusChange();
    } catch (err: any) {
      actionError = err?.message ?? 'Failed to start media model';
    } finally {
      pendingKey = null;
    }
  }

  async function stopModels() {
    actionError = '';
    try {
      await api.gpuStop('all');
      onStatusChange();
    } catch (err: any) {
      actionError = err?.message ?? 'Failed to stop model';
    }
  }

  async function refreshLogs() {
    try {
      const res = await api.gpuLogs(80);
      logsText = res.logs || 'No logs yet.';
    } catch (err: any) {
      logsText = err?.message ?? 'Could not fetch logs.';
    }
  }

  async function toggleLogs() {
    logsOpen = !logsOpen;
    if (logsOpen && status?.online) await refreshLogs();
  }

  async function shutdownRuntime() {
    actionError = '';
    try {
      await api.gpuShutdown();
      confirmShutdown = false;
      onStatusChange();
    } catch (err: any) {
      actionError = err?.message ?? 'Shutdown request failed';
    }
  }
</script>

{#if open}
  <button
    type="button"
    aria-label="Close GPU drawer"
    onclick={onClose}
    class="fixed inset-0 bg-black/55 z-40"
  ></button>

  <aside
    class="fixed inset-y-0 right-0 w-[400px] max-w-[94vw] bg-deep border-l border-hairline z-50 flex flex-col p-5 gap-4 shadow-2xl"
    aria-label="Colab GPU Controller"
  >
    <!-- Header -->
    <div class="flex items-start justify-between gap-2 pb-3 border-b border-[#292b30]">
      <div class="min-w-0">
        <h2 class="text-[18px] font-medium text-text">Colab GPU</h2>
        {#if status?.online && !status?.unauthorized}
          <div class="text-[11.5px] font-mono text-live truncate mt-0.5">
            {status.locked ? 'Locked · GATEWAY_API_KEY' : 'Open (no key)'}
          </div>
        {:else if status?.unauthorized}
          <div class="text-[11.5px] font-mono text-danger mt-0.5">Auth failed (401) — check API key</div>
        {:else if status?.configured}
          <div class="text-[11.5px] font-mono text-text-muted mt-0.5">Offline — run launcher.ipynb in Colab</div>
        {:else}
          <div class="text-[11.5px] font-mono text-text-muted mt-0.5">Gateway URL not configured</div>
        {/if}
      </div>
      <button
        type="button"
        onclick={onClose}
        class="w-7 h-7 rounded-md flex items-center justify-center text-text-muted hover:text-text hover:bg-raised transition-colors"
        aria-label="Close"
      >
        ✕
      </button>
    </div>

    <!-- VRAM Card -->
    <div class="bg-card border border-[#292b30] rounded-xl p-3.5 space-y-2">
      <div class="flex items-center justify-between text-xs">
        <span class="text-text-sec">{gpuShortName} VRAM</span>
        <span class="font-mono text-text tabular-nums">
          {#if status?.gpu?.total_mb}
            {usedGb} / {totalGb} GB
          {:else}
            —
          {/if}
        </span>
      </div>
      <div class="h-1.5 rounded-sm bg-bg overflow-hidden">
        <div
          class="h-full rounded-sm transition-[width] duration-300 {vramPct > 92 ? 'bg-danger' : 'bg-live'}"
          style="width: {vramPct}%"
        ></div>
      </div>
      {#if status?.busy}
        <div class="text-[11.5px] font-mono text-accent pt-0.5">{status.busyLabel || 'Loading model…'}</div>
      {:else if status?.lastError || actionError}
        <div class="text-[11.5px] font-mono text-danger pt-0.5 break-words">{actionError || status?.lastError}</div>
      {/if}
    </div>

    {#if !status?.configured || !status?.online}
      <div class="bg-card border border-hairline rounded-xl p-4 space-y-2.5 text-xs text-text-sec">
        <p>Start <code class="font-mono text-text">colab/launcher.ipynb</code> in Colab, then check your gateway URL and API key in Connections.</p>
        <div class="flex gap-2">
          <button
            type="button"
            onclick={onStatusChange}
            class="h-8 px-3 rounded-lg bg-raised border border-hairline text-text hover:bg-bg"
          >
            Retry
          </button>
          <button
            type="button"
            onclick={() => {
              onClose();
              onOpenConnections();
            }}
            class="h-8 px-3 rounded-lg bg-bg border border-hairline text-text-sec hover:text-text"
          >
            Open Connections
          </button>
        </div>
      </div>
    {/if}

    <!-- Models List -->
    <div class="flex-1 overflow-y-auto space-y-4 pr-0.5">
      <div class="space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="text-text-muted font-medium">Chat models (auto-applies spell)</span>
          <label class="flex items-center gap-1.5 text-text-sec cursor-pointer">
            <input type="checkbox" bind:checked={useVision} class="accent-[#5865f2]" />
            <span>Vision</span>
          </label>
        </div>
        <div class="space-y-1.5">
          {#each llms as m (m.key)}
            {@const isLoaded = status?.llm === m.key}
            {@const isDisabled = !status?.online || Boolean(status?.busy) || pendingKey !== null}
            <button
              type="button"
              disabled={isDisabled || isLoaded}
              onclick={() => loadLlm(m.key, Boolean(m.has_vision))}
              class="w-full text-left px-3 py-2.5 rounded-lg border transition-colors flex items-center justify-between gap-3 {isLoaded ? 'bg-raised border-accent' : 'bg-bg border-[#292b30] hover:bg-card hover:border-hairline'} disabled:opacity-60"
            >
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-text truncate">{m.key}</div>
                <div class="text-[11.5px] text-text-muted truncate">{m.description}</div>
              </div>
              <span class="text-[11px] font-mono shrink-0 tabular-nums {isLoaded ? 'text-live' : 'text-text-muted'}">
                {#if isLoaded}
                  Loaded
                {:else if pendingKey === m.key}
                  …
                {:else if m.vram_gb}
                  {m.vram_gb} GB
                {/if}
              </span>
            </button>
          {/each}
        </div>
      </div>

      <div class="space-y-2">
        <div class="text-xs text-text-muted font-medium">Image and video models</div>
        <div class="space-y-1.5">
          {#each mediaModels as m (m.key)}
            {@const isLoaded = status?.media === m.key}
            {@const isDisabled = !status?.online || Boolean(status?.busy) || pendingKey !== null}
            <button
              type="button"
              disabled={isDisabled || isLoaded}
              onclick={() => loadMedia(m.key)}
              class="w-full text-left px-3 py-2.5 rounded-lg border transition-colors flex items-center justify-between gap-3 {isLoaded ? 'bg-raised border-accent' : 'bg-bg border-[#292b30] hover:bg-card hover:border-hairline'} disabled:opacity-60"
            >
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-text truncate">{m.key}</div>
                <div class="text-[11.5px] text-text-muted truncate">{m.description}</div>
              </div>
              <span class="text-[11px] font-mono shrink-0 uppercase {isLoaded ? 'text-live' : 'text-text-muted'}">
                {isLoaded ? 'Loaded' : m.kind}
              </span>
            </button>
          {/each}
        </div>
      </div>

      <!-- Collapsible Logs -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <button type="button" onclick={toggleLogs} class="text-xs text-text-sec hover:text-text">
            {logsOpen ? 'Hide startup logs' : 'Show startup logs'}
          </button>
          {#if logsOpen && status?.online}
            <button type="button" onclick={refreshLogs} class="text-[11.5px] font-mono text-text-muted hover:text-text">
              Refresh
            </button>
          {/if}
        </div>
        {#if logsOpen}
          <pre class="bg-bg border border-[#292b30] rounded-lg p-2.5 text-[11px] font-mono text-text-sec max-h-48 overflow-auto whitespace-pre-wrap">{logsText || 'No logs loaded.'}</pre>
        {/if}
      </div>
    </div>

    <!-- Footer Controls -->
    <div class="pt-3 border-t border-[#292b30] space-y-2">
      {#if status?.online && (status?.llm || status?.media)}
        <button
          type="button"
          onclick={stopModels}
          class="w-full h-9 rounded-lg bg-card border border-hairline text-xs text-text-sec hover:text-text hover:bg-raised transition-colors"
        >
          Unload active model
        </button>
      {/if}

      {#if confirmShutdown}
        <div class="flex gap-2">
          <button
            type="button"
            onclick={() => (confirmShutdown = false)}
            class="flex-1 h-10 rounded-lg bg-raised text-xs text-text-sec hover:text-text"
          >
            Cancel
          </button>
          <button
            type="button"
            onclick={shutdownRuntime}
            class="flex-1 h-10 rounded-lg bg-danger text-white text-xs font-medium"
          >
            Confirm stop
          </button>
        </div>
      {:else}
        <button
          type="button"
          disabled={!status?.online}
          onclick={() => (confirmShutdown = true)}
          class="w-full h-10 rounded-lg bg-card border border-danger text-danger text-xs font-medium hover:bg-danger/10 disabled:opacity-40 transition-colors"
        >
          Stop runtime and release GPU
        </button>
      {/if}
    </div>
  </aside>
{/if}
