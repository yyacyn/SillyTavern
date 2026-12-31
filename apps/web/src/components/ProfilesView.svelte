<script lang="ts">
  import { api } from '../lib/api';
  import type { ModelProfile, Persona } from '../lib/types';

  let {
    profiles = [],
    personas = [],
    config = {},
    secrets = {},
    secretSlots = {},
    onRefresh,
  }: {
    profiles: ModelProfile[];
    personas: Persona[];
    config: Record<string, any>;
    secrets: Record<string, boolean>;
    secretSlots: Record<string, Array<{ id: string; label: string; active: boolean }>>;
    onRefresh: () => void;
  } = $props();

  let subTab = $state<'connections' | 'keys' | 'spells' | 'personas' | 'data'>('connections');
  let gatewayUrl = $state('');
  let gatewayKey = $state('');
  let mediaUrl = $state('');
  let mediaKey = $state('');
  let lanPin = $state('');
  let statusMsg = $state('');
  let importing = $state(false);

  // Multi-key manager state
  let addingSlot = $state<string | null>(null);
  let newKeyLabel = $state('');
  let newKeyValue = $state('');
  let newCustomSlot = $state('');

  const SLOT_GROUPS: Array<{ title: string; slots: Array<{ key: string; name: string }> }> = [
    {
      title: 'Main chat API keys',
      slots: [
        { key: 'api_key_custom', name: 'Custom / Colab / Kobold' },
        { key: 'api_key_openrouter', name: 'OpenRouter' },
        { key: 'api_key_workers_ai', name: 'Cloudflare Workers AI' },
        { key: 'api_key_huggingface', name: 'HuggingFace (Chat)' },
      ],
    },
    {
      title: 'Image & media gen API keys',
      slots: [
        { key: 'api_key_sd_huggingface', name: 'HuggingFace Space (Image Gen)' },
        { key: 'api_key_sd_custom', name: 'Custom Image Gen' },
      ],
    },
  ];

  async function addKeyToSlot(slot: string) {
    if (!newKeyValue.trim()) return;
    await api.addSecretEntry(slot, newKeyLabel.trim(), newKeyValue.trim());
    newKeyLabel = '';
    newKeyValue = '';
    addingSlot = null;
    statusMsg = `Added key to ${slot}`;
    onRefresh();
  }

  async function activateKey(slot: string, id: string) {
    await api.activateSecretEntry(slot, id);
    statusMsg = `Switched active key for ${slot}`;
    onRefresh();
  }

  async function removeKey(slot: string, id: string) {
    await api.deleteSecretEntry(slot, id);
    statusMsg = `Removed key from ${slot}`;
    onRefresh();
  }

  // Selected chat profile editor + add new endpoint state
  let editingId = $state<string | null>(null);
  let epName = $state('');
  let epUrl = $state('');
  let epModel = $state('');
  let epSecretRef = $state('');
  let epKey = $state('');
  let epKeyLabel = $state('');
  let addingNew = $state(false);
  let testingEp = $state(false);
  let testEpResult = $state<{ ok: boolean; latencyMs: number; models: string[]; error?: string } | null>(null);

  let slotEntriesList = $derived(
    Object.entries(secretSlots)
      .filter(([, entries]) => entries.length > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  );

  function hasSecretRef(ref: string): boolean {
    if (!ref) return false;
    const sep = ref.indexOf('::');
    if (sep > 0) {
      const slot = ref.slice(0, sep);
      const id = ref.slice(sep + 2);
      return Boolean(secretSlots[slot]?.some((e) => e.id === id) || secrets[slot]);
    }
    return Boolean(secrets[ref]);
  }

  function secretRefLabel(ref: string): string {
    if (!ref) return 'No key';
    const sep = ref.indexOf('::');
    if (sep > 0) {
      const slot = ref.slice(0, sep);
      const id = ref.slice(sep + 2);
      const found = secretSlots[slot]?.find((e) => e.id === id);
      return found ? found.label : slot;
    }
    return ref;
  }

  $effect(() => {
    gatewayUrl = config?.colab_gateway_url?.url ?? '';
    mediaUrl = config?.media_endpoint_url?.url ?? '';
  });

  function startEditProfile(p: ModelProfile) {
    addingNew = false;
    editingId = editingId === p.id ? null : p.id;
    epName = p.name;
    epUrl = p.baseUrl;
    epModel = p.modelId;
    epSecretRef = p.secretKeyName || '';
    epKey = '';
    epKeyLabel = '';
    testEpResult = null;
  }

  function startAddProfile() {
    editingId = null;
    addingNew = !addingNew;
    epName = '';
    epUrl = '';
    epModel = '';
    epSecretRef = 'api_key_custom';
    epKey = '';
    epKeyLabel = '';
    testEpResult = null;
  }

  async function testEndpoint(profileId?: string) {
    testingEp = true;
    testEpResult = null;
    try {
      const res = await api.testProfile({
        profileId,
        baseUrl: epUrl.trim(),
        ...(epSecretRef === '__new__' && epKey.trim()
          ? { apiKey: epKey.trim() }
          : epSecretRef && epSecretRef !== '__new__'
            ? { secretKeyName: epSecretRef }
            : {}),
      });
      testEpResult = res;
      if (res.ok && !epModel.trim() && res.models[0]) {
        epModel = res.models[0];
      }
    } catch (e: any) {
      testEpResult = { ok: false, latencyMs: 0, models: [], error: e?.message ?? 'Test failed' };
    } finally {
      testingEp = false;
    }
  }

  async function saveProfileEdits() {
    const isNewKey = epSecretRef === '__new__';
    if (addingNew) {
      if (!epName.trim()) return;
      await api.createProfile({
        name: epName.trim(),
        baseUrl: epUrl.trim(),
        modelId: epModel.trim(),
        secretKeyName: isNewKey ? 'api_key_custom' : epSecretRef,
        ...(isNewKey && epKey.trim()
          ? { apiKey: epKey.trim(), apiKeyLabel: epKeyLabel.trim() || epName.trim() }
          : {}),
      });
      addingNew = false;
      epKey = '';
      epKeyLabel = '';
      statusMsg = `Added endpoint ${epName.trim()}`;
      onRefresh();
      return;
    }
    if (!editingId) return;
    await api.updateProfile(editingId, {
      name: epName.trim(),
      baseUrl: epUrl.trim(),
      modelId: epModel.trim(),
      ...(isNewKey
        ? (epKey.trim() ? { apiKey: epKey.trim(), apiKeyLabel: epKeyLabel.trim() || epName.trim() } : {})
        : { secretKeyName: epSecretRef }),
    });
    epKey = '';
    epKeyLabel = '';
    statusMsg = `Saved ${epName.trim()}`;
    onRefresh();
  }

  async function saveGateway() {
    await api.setConfig('colab_gateway_url', { url: gatewayUrl.trim() });
    await api.setConfig('media_endpoint_url', { url: mediaUrl.trim() });
    if (gatewayKey.trim()) {
      await api.setSecret('GATEWAY_API_KEY', gatewayKey.trim());
      gatewayKey = '';
    }
    if (mediaKey.trim()) {
      await api.setSecret('IMAGE_API_KEY', mediaKey.trim());
      mediaKey = '';
    }
    statusMsg = 'Saved connection settings and API keys';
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
    {#each [['connections', 'Connections'], ['keys', 'API keys'], ['spells', 'Model spells'], ['personas', 'Personas'], ['data', 'Data & access']] as [id, label]}
      <button
        type="button"
        onclick={() => (subTab = id as typeof subTab)}
        class="shrink-0 md:w-full h-9 px-3 md:px-2.5 rounded-lg text-left text-xs md:text-[13.5px] whitespace-nowrap transition-colors {subTab === id ? 'bg-raised border border-hairline text-text font-medium' : 'text-text-sec hover:bg-card hover:text-text'}"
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
          <div class="flex items-center justify-between">
            <div class="text-sm font-medium text-text">Chat endpoints &amp; API keys</div>
            <button type="button" onclick={startAddProfile} class="h-8 px-3 rounded-lg bg-raised border border-hairline text-xs text-text hover:bg-bg">
              {addingNew ? 'Cancel' : '+ Add endpoint'}
            </button>
          </div>

          {#if addingNew}
            <div class="p-3.5 rounded-lg bg-bg border border-hairline space-y-2.5 text-xs">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input bind:value={epName} placeholder="Profile name (e.g. OpenRouter)" class="h-9 px-3 bg-card border border-hairline rounded-lg text-text outline-none" />
                <input list="ep-models-list" bind:value={epModel} placeholder="Model ID (optional)" class="h-9 px-3 bg-card border border-hairline rounded-lg font-mono text-text outline-none" />
              </div>
              <input bind:value={epUrl} placeholder="Base URL (https://.../v1)" class="w-full h-9 px-3 bg-card border border-hairline rounded-lg font-mono text-text outline-none" />
              <div class="flex flex-wrap gap-2">
                <select
                  bind:value={epSecretRef}
                  aria-label="API key"
                  class="flex-1 min-w-[200px] h-9 px-2.5 bg-card border border-hairline rounded-lg text-xs text-text outline-none"
                >
                  <option value="">No API key</option>
                  {#each slotEntriesList as [slot, entries] (slot)}
                    <optgroup label={slot}>
                      <option value={slot}>{slot} (active key)</option>
                      {#each entries as entry (entry.id)}
                        <option value={`${slot}::${entry.id}`}>{entry.label}{entry.active ? ' (active)' : ''}</option>
                      {/each}
                    </optgroup>
                  {/each}
                  <option value="__new__">+ Add new key…</option>
                </select>
                <button type="button" disabled={testingEp} onclick={() => testEndpoint()} class="h-9 px-3 rounded-lg bg-raised border border-hairline text-text hover:bg-card disabled:opacity-50">
                  {testingEp ? 'Testing…' : 'Test connection'}
                </button>
                <button type="button" onclick={saveProfileEdits} class="h-9 px-4 rounded-lg bg-accent text-white font-medium">Add</button>
              </div>
              {#if epSecretRef === '__new__'}
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input bind:value={epKeyLabel} placeholder="Key label (e.g. unorouter)" class="h-9 px-3 bg-card border border-hairline rounded-lg text-text outline-none" />
                  <input type="password" bind:value={epKey} placeholder="Paste new API key" class="sm:col-span-2 h-9 px-3 bg-card border border-hairline rounded-lg font-mono text-text outline-none" />
                </div>
              {/if}
              {#if testEpResult}
                <div class="text-[11px] font-mono {testEpResult.ok ? 'text-live' : 'text-danger'} break-words">
                  {testEpResult.ok ? `OK · ${testEpResult.latencyMs} ms · ${testEpResult.models.length} models fetched` : testEpResult.error}
                </div>
              {/if}
            </div>
          {/if}

          <datalist id="ep-models-list">
            {#each testEpResult?.models ?? [] as m (m)}
              <option value={m}></option>
            {/each}
          </datalist>

          <div class="space-y-1.5">
            {#each profiles as p (p.id)}
              {@const hasKey = hasSecretRef(p.secretKeyName)}
              <div class="rounded-lg border {p.isActive ? 'bg-raised border-hairline' : 'bg-bg/40 border-[#292b30]'}">
                <div class="h-11 px-3 flex items-center justify-between gap-2">
                  <button type="button" onclick={() => activate(p.id)} class="flex items-center gap-3 min-w-0 flex-1 text-left">
                    <span class="w-1.5 h-1.5 rounded-full {p.isActive ? 'bg-live' : 'bg-text-muted'} shrink-0"></span>
                    <span class="text-[13.5px] {p.isActive ? 'text-text font-medium' : 'text-text-sec'} w-28 shrink-0 truncate">{p.name}</span>
                    <span class="text-xs font-mono text-text-muted truncate hidden sm:inline">{p.baseUrl || p.providerType}</span>
                  </button>
                  <div class="flex items-center gap-3 shrink-0 text-xs font-mono">
                    <span class="{hasKey ? 'text-live' : 'text-text-muted'} max-w-[140px] truncate" title={secretRefLabel(p.secretKeyName)}>
                      {hasKey ? (p.secretKeyName.includes('::') ? secretRefLabel(p.secretKeyName) : 'Key saved') : 'No key'}
                    </span>
                    <button type="button" onclick={() => startEditProfile(p)} class="text-text-sec hover:text-text font-sans">
                      {editingId === p.id ? 'Close' : 'Edit'}
                    </button>
                  </div>
                </div>

                {#if editingId === p.id}
                  <div class="px-3 pb-3 pt-2 border-t border-[#292b30] space-y-2.5 text-xs">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input bind:value={epName} placeholder="Name" class="h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
                      <input list="ep-models-list" bind:value={epModel} placeholder="Model ID (optional)" class="h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                    </div>
                    <input bind:value={epUrl} placeholder="Base URL (https://.../v1)" class="w-full h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                    <div class="flex flex-wrap gap-2">
                      <select
                        bind:value={epSecretRef}
                        aria-label="API key"
                        class="flex-1 min-w-[200px] h-8 px-2 bg-bg border border-hairline rounded-lg text-xs text-text outline-none"
                      >
                        <option value="">No API key</option>
                        {#each slotEntriesList as [slot, entries] (slot)}
                          <optgroup label={slot}>
                            <option value={slot}>{slot} (active key)</option>
                            {#each entries as entry (entry.id)}
                              <option value={`${slot}::${entry.id}`}>{entry.label}{entry.active ? ' (active)' : ''}</option>
                            {/each}
                          </optgroup>
                        {/each}
                        <option value="__new__">+ Add new key…</option>
                      </select>
                      <button type="button" disabled={testingEp} onclick={() => testEndpoint(p.id)} class="h-8 px-3 rounded-lg bg-bg border border-hairline text-text hover:bg-card disabled:opacity-50">
                        {testingEp ? 'Testing…' : 'Test connection'}
                      </button>
                      <button type="button" onclick={saveProfileEdits} class="h-8 px-3.5 rounded-lg bg-accent text-white font-medium">Save</button>
                    </div>
                    {#if epSecretRef === '__new__'}
                      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input bind:value={epKeyLabel} placeholder="Key label (e.g. unorouter)" class="h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
                        <input type="password" bind:value={epKey} placeholder="Paste new API key" class="sm:col-span-2 h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                      </div>
                    {/if}
                    {#if testEpResult}
                      <div class="text-[11px] font-mono {testEpResult.ok ? 'text-live' : 'text-danger'} break-words">
                        {testEpResult.ok ? `OK · ${testEpResult.latencyMs} ms · ${testEpResult.models.length} models fetched` : testEpResult.error}
                      </div>
                      {#if testEpResult.ok && testEpResult.models.length > 0}
                        <select
                          value={epModel}
                          onchange={(e) => (epModel = e.currentTarget.value)}
                          class="w-full h-8 px-2 bg-bg border border-hairline rounded-lg font-mono text-[11px] text-text outline-none"
                        >
                          <option value="">Pick from {testEpResult.models.length} available models…</option>
                          {#each testEpResult.models as m (m)}
                            <option value={m}>{m}</option>
                          {/each}
                        </select>
                      {/if}
                    {/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-5 space-y-3">
          <div>
            <div class="text-sm font-medium text-text">Image and video generation</div>
            <div class="text-xs text-text-muted">HF Space / Gradio URL and API key (falls back to GATEWAY_API_KEY for your Colab tunnel)</div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div class="md:col-span-3 space-y-1.5">
              <span class="text-xs text-text-sec block">Endpoint URL</span>
              <input bind:value={mediaUrl} placeholder="HF Space URL or Colab gateway" class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none focus:border-text-muted" />
            </div>
            <div class="md:col-span-2 space-y-1.5">
              <div class="flex justify-between text-xs">
                <span class="font-mono text-text-sec">IMAGE_API_KEY</span>
                <span class="font-mono {secrets.IMAGE_API_KEY ? 'text-live' : 'text-text-muted'}">{secrets.IMAGE_API_KEY ? 'Key saved' : 'Unset'}</span>
              </div>
              <input type="password" bind:value={mediaKey} placeholder={secrets.IMAGE_API_KEY ? '••••••••••••••••' : 'HF token or image API key'} class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none focus:border-text-muted" />
            </div>
          </div>
        </div>

        <div class="flex justify-end">
          <button type="button" onclick={saveGateway} class="h-9 px-5 rounded-lg bg-accent text-white text-[13px] font-medium hover:brightness-110">
            Save changes
          </button>
        </div>
      {:else if subTab === 'keys'}
        <div>
          <h2 class="text-[22px] font-medium text-text">API keys</h2>
          <p class="text-[13.5px] text-text-sec mt-1">Each provider or image generator can hold multiple labeled keys. Click a key to make it active.</p>
        </div>

        {#each SLOT_GROUPS as group}
          <div class="space-y-3">
            <div class="text-xs font-medium text-text-muted">{group.title}</div>
            {#each group.slots as slot}
              {@const entries = secretSlots[slot.key] ?? []}
              <div class="bg-card border border-hairline rounded-xl p-4 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <div>
                    <div class="text-sm font-medium text-text">{slot.name}</div>
                    <div class="text-[11.5px] font-mono text-text-muted">{slot.key} · {entries.length} key{entries.length === 1 ? '' : 's'}</div>
                  </div>
                  <button
                    type="button"
                    onclick={() => {
                      addingSlot = addingSlot === slot.key ? null : slot.key;
                      newKeyLabel = '';
                      newKeyValue = '';
                    }}
                    class="h-8 px-3 rounded-lg bg-raised border border-hairline text-xs text-text hover:bg-bg"
                  >
                    {addingSlot === slot.key ? 'Cancel' : '+ Add key'}
                  </button>
                </div>

                {#if addingSlot === slot.key}
                  <div class="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-1 text-xs">
                    <input bind:value={newKeyLabel} placeholder="Label (e.g. colab, main)" class="sm:col-span-2 h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
                    <input type="password" bind:value={newKeyValue} placeholder="Paste API key" class="sm:col-span-2 h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                    <button type="button" onclick={() => addKeyToSlot(slot.key)} class="h-8 px-3 rounded-lg bg-accent text-white font-medium">Save</button>
                  </div>
                {/if}

                {#if entries.length > 0}
                  <div class="space-y-1">
                    {#each entries as entry (entry.id)}
                      <div class="h-9 px-3 rounded-lg flex items-center justify-between gap-2 {entry.active ? 'bg-raised border border-hairline' : 'bg-bg/50 border border-[#292b30]'}">
                        <button type="button" onclick={() => activateKey(slot.key, entry.id)} class="flex items-center gap-2.5 min-w-0 flex-1 text-left">
                          <span class="w-1.5 h-1.5 rounded-full {entry.active ? 'bg-live' : 'bg-text-muted'} shrink-0"></span>
                          <span class="text-xs {entry.active ? 'text-text font-medium' : 'text-text-sec'} truncate">{entry.label}</span>
                        </button>
                        <div class="flex items-center gap-3 text-[11.5px] font-mono shrink-0">
                          <span class="{entry.active ? 'text-live' : 'text-text-muted'}">{entry.active ? 'Active' : 'Use'}</span>
                          <button type="button" onclick={() => removeKey(slot.key, entry.id)} class="text-text-muted hover:text-danger font-sans">Delete</button>
                        </div>
                      </div>
                    {/each}
                  </div>
                {:else}
                  <div class="text-xs text-text-muted">No keys stored in this slot.</div>
                {/if}
              </div>
            {/each}
          </div>
        {/each}

        <!-- Add custom key slot for future models -->
        <div class="bg-card border border-hairline rounded-xl p-4 space-y-2.5">
          <div class="text-sm font-medium text-text">Add key for another model / provider</div>
          <div class="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
            <input bind:value={newCustomSlot} placeholder="Slot (e.g. api_key_video)" class="sm:col-span-2 h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
            <input bind:value={newKeyLabel} placeholder="Label" class="sm:col-span-1 h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
            <input type="password" bind:value={newKeyValue} placeholder="API key" class="sm:col-span-2 h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
            <button
              type="button"
              onclick={() => {
                if (!newCustomSlot.trim() || !newKeyValue.trim()) return;
                addKeyToSlot(newCustomSlot.trim());
                newCustomSlot = '';
              }}
              class="h-8 px-3 rounded-lg bg-accent text-white font-medium"
            >
              Add
            </button>
          </div>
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

        <div class="bg-card border border-hairline rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium text-text">Import from SillyTavern</div>
            <div class="text-xs text-text-muted font-mono mt-0.5 truncate">C:\SillyTavern\data\default-user</div>
          </div>
          <button type="button" disabled={importing} onclick={runImport} class="h-9 px-4 rounded-lg bg-raised border border-hairline text-xs font-medium text-text hover:bg-bg disabled:opacity-50 shrink-0 self-start sm:self-auto">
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
