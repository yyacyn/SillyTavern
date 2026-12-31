<script lang="ts">
  import { api } from '../lib/api';
  import type { ModelProfile, Persona } from '../lib/types';

  let {
    profiles = [],
    personas = [],
    config = {},
    secrets = {},
    onRefresh,
  }: {
    profiles: ModelProfile[];
    personas: Persona[];
    config: Record<string, any>;
    secrets: Record<string, boolean>;
    onRefresh: () => void;
  } = $props();

  let subTab = $state<'connections' | 'spells' | 'personas' | 'data'>('connections');
  let gatewayUrl = $state('');
  let gatewayKey = $state('');
  let mediaUrl = $state('');
  let lanPin = $state('');
  let statusMsg = $state('');
  let importing = $state(false);

  $effect(() => {
    gatewayUrl = config?.colab_gateway_url?.url ?? '';
    mediaUrl = config?.media_endpoint_url?.url ?? '';
  });

  async function saveGateway() {
    await api.setConfig('colab_gateway_url', { url: gatewayUrl.trim() });
    await api.setConfig('media_endpoint_url', { url: mediaUrl.trim() });
    if (gatewayKey.trim()) {
      await api.setSecret('GATEWAY_API_KEY', gatewayKey.trim());
      gatewayKey = '';
    }
    statusMsg = 'Saved connection settings';
    onRefresh();
  }

  async function activate(id: string) {
    await api.activateProfile(id);
    statusMsg = 'Switched active profile';
    onRefresh();
  }

  async function saveSpell(p: ModelProfile, spell: string) {
    await api.updateProfile(p.id, { modelSpell: spell });
    statusMsg = `Saved spell for ${p.name}`;
    onRefresh();
  }

  async function runImport() {
    importing = true;
    statusMsg = 'Importing from C:/SillyTavern/data/default-user...';
    try {
      const res = await api.importSillyTavern();
      const s = res.stats as any;
      statusMsg = `Imported ${s.characters} characters, ${s.chats} chats, ${s.mediaAssets} gallery assets`;
      onRefresh();
    } catch (e: any) {
      statusMsg = `Import error: ${e.message}`;
    } finally {
      importing = false;
    }
  }

  async function savePin() {
    await api.setLanPin(lanPin.trim() || null);
    statusMsg = lanPin.trim() ? 'LAN PIN enabled' : 'LAN PIN disabled';
    lanPin = '';
  }
</script>

<div class="flex-1 flex flex-col md:flex-row min-h-0 bg-bg">
  <!-- Settings Nav (horizontal strip on mobile, sidebar on desktop) -->
  <aside class="w-full md:w-64 shrink-0 bg-deep border-b md:border-b-0 md:border-r border-hairline p-2.5 md:p-4 flex md:flex-col gap-1 overflow-x-auto select-none">
    <div class="hidden md:block px-2.5 pb-2 text-xs font-medium text-text-muted">Profiles &amp; settings</div>
    {#each [['connections', 'Connections'], ['spells', 'Model spells'], ['personas', 'Personas'], ['data', 'Data & access']] as [id, label]}
      <button
        type="button"
        onclick={() => (subTab = id as typeof subTab)}
        class="shrink-0 md:w-full h-9 px-3 md:px-2.5 rounded-lg text-left text-xs md:text-[13.5px] transition-colors {subTab === id ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-sec hover:bg-card hover:text-text'}"
      >
        {label}
      </button>
    {/each}
  </aside>

  <!-- Right Settings Canvas -->
  <div class="flex-1 overflow-y-auto px-4 sm:px-8 md:px-12 py-5 sm:py-8">
    <div class="max-w-[820px] space-y-6">
      {#if statusMsg}
        <div class="px-3.5 py-2 rounded-lg bg-card border border-hairline text-xs font-mono text-live flex justify-between items-center">
          <span>{statusMsg}</span>
          <button type="button" onclick={() => (statusMsg = '')} class="text-text-muted hover:text-text">✕</button>
        </div>
      {/if}

      {#if subTab === 'connections'}
        <div>
          <h2 class="text-[22px] font-medium text-text">Connections</h2>
          <p class="text-[13.5px] text-text-sec mt-1">OpenAI-compatible endpoints and API keys. Secrets stay on disk in data/secrets.json.</p>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-5 space-y-4">
          <div>
            <div class="text-sm font-medium text-text">Colab gateway</div>
            <div class="text-xs text-text-muted">Powers chat routing, the GPU drawer, and automatic shutdown on exit</div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div class="md:col-span-3 space-y-1.5">
              <label class="text-xs text-text-sec">Gateway URL</label>
              <input bind:value={gatewayUrl} placeholder="https://your-domain.ngrok-free.dev" class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none focus:border-text-muted" />
            </div>
            <div class="md:col-span-2 space-y-1.5">
              <div class="flex justify-between text-xs">
                <span class="font-mono text-text-sec">GATEWAY_API_KEY</span>
                <span class="font-mono {secrets.GATEWAY_API_KEY ? 'text-live' : 'text-text-muted'}">{secrets.GATEWAY_API_KEY ? 'Locked' : 'Unset'}</span>
              </div>
              <input type="password" bind:value={gatewayKey} placeholder={secrets.GATEWAY_API_KEY ? '••••••••••••••••' : 'Set key'} class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none focus:border-text-muted" />
            </div>
          </div>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-5 space-y-3">
          <div class="text-sm font-medium text-text">Chat endpoints</div>
          <div class="space-y-1">
            {#each profiles as p (p.id)}
              <button
                type="button"
                onclick={() => activate(p.id)}
                class="w-full h-11 px-3 rounded-lg flex items-center justify-between text-left transition-colors {p.isActive ? 'bg-raised border border-hairline' : 'hover:bg-bg'}"
              >
                <div class="flex items-center gap-3 min-w-0">
                  <span class="w-1.5 h-1.5 rounded-full {p.isActive ? 'bg-live' : 'bg-text-muted'} shrink-0"></span>
                  <span class="text-[13.5px] {p.isActive ? 'text-text font-medium' : 'text-text-sec'} w-32 shrink-0 truncate">{p.name}</span>
                  <span class="text-xs font-mono text-text-muted truncate">{p.baseUrl || p.providerType}</span>
                </div>
                <span class="text-xs font-mono {p.isActive ? 'text-live' : 'text-text-muted'} shrink-0">
                  {p.isActive ? 'Active' : 'Select'}
                </span>
              </button>
            {/each}
          </div>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-5 space-y-2.5">
          <div class="text-sm font-medium text-text">Image and video endpoint</div>
          <input bind:value={mediaUrl} placeholder="HF Space URL or Colab gateway" class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none focus:border-text-muted" />
        </div>

        <div class="flex justify-end">
          <button type="button" onclick={saveGateway} class="h-9 px-5 rounded-lg bg-accent text-white text-[13px] font-medium hover:brightness-110">
            Save changes
          </button>
        </div>
      {:else if subTab === 'spells'}
        <div>
          <h2 class="text-[22px] font-medium text-text">Model spells</h2>
          <p class="text-[13.5px] text-text-sec mt-1">Per-model behavioral prompt injected ahead of character cards.</p>
        </div>
        <div class="space-y-4">
          {#each profiles as p (p.id)}
            <div class="bg-card border border-hairline rounded-xl p-4 space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-sm font-medium text-text">{p.name}</span>
                <span class="text-xs font-mono text-text-muted">{p.modelId || p.providerType}</span>
              </div>
              <textarea
                value={p.modelSpell}
                onblur={(e) => saveSpell(p, e.currentTarget.value)}
                rows="3"
                placeholder="Write a spell for {p.name}..."
                class="w-full bg-bg border border-hairline rounded-lg p-2.5 text-xs text-text leading-relaxed outline-none focus:border-text-muted"
              ></textarea>
            </div>
          {/each}
        </div>
      {:else if subTab === 'personas'}
        <div>
          <h2 class="text-[22px] font-medium text-text">Personas</h2>
          <p class="text-[13.5px] text-text-sec mt-1">Your identity injected into {'{{user}}'}.</p>
        </div>
        <div class="space-y-3">
          {#each personas as per (per.id)}
            <div class="bg-card border border-hairline rounded-xl p-4 space-y-1">
              <div class="flex items-center justify-between">
                <span class="text-sm font-medium text-text">{per.name}</span>
                {#if per.isDefault}<span class="text-xs font-mono text-live">Default</span>{/if}
              </div>
              <p class="text-xs text-text-sec whitespace-pre-wrap">{per.description || 'No description'}</p>
            </div>
          {/each}
        </div>
      {:else}
        <div>
          <h2 class="text-[22px] font-medium text-text">Data &amp; access</h2>
          <p class="text-[13.5px] text-text-sec mt-1">Import from SillyTavern and configure phone LAN PIN lock.</p>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium text-text">Import from SillyTavern</div>
            <div class="text-xs text-text-muted font-mono mt-0.5">C:\SillyTavern\data\default-user</div>
          </div>
          <button type="button" disabled={importing} onclick={runImport} class="h-9 px-4 rounded-lg bg-raised border border-hairline text-xs font-medium text-text hover:bg-bg disabled:opacity-50">
            {importing ? 'Importing...' : 'Run import'}
          </button>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-5 space-y-3">
          <div>
            <div class="text-sm font-medium text-text">LAN PIN lock (for phone on Wi-Fi)</div>
            <div class="text-xs text-text-muted">Localhost (127.0.0.1) is always unlocked. Leave blank and save to disable.</div>
          </div>
          <div class="flex gap-2">
            <input type="password" bind:value={lanPin} placeholder="Enter PIN (or blank to disable)" class="flex-1 h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none" />
            <button type="button" onclick={savePin} class="h-9 px-4 rounded-lg bg-accent text-white text-xs font-medium">Update PIN</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>
