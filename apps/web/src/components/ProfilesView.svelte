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

  interface UserNote {
    id: string;
    title: string;
    text: string;
    updatedAt: string;
  }

  let subTab = $state<'connections' | 'spells' | 'personas' | 'notes' | 'data'>('connections');
  let userNotes = $state<UserNote[]>([]);
  let activeNoteId = $state<string | null>(null);
  let activeNote = $derived(userNotes.find((n) => n.id === activeNoteId) ?? userNotes[0] ?? null);
  let gatewayUrl = $state('');
  let gatewayKey = $state('');
  let mediaUrl = $state('');
  let mediaSlot = $derived(
    mediaUrl.includes('huggingface') || mediaUrl.includes('hf.space')
      ? 'api_key_sd_huggingface'
      : 'api_key_sd_custom',
  );
  let mediaKey = $state('');
  let mediaKeyLabel = $state('');
  let lanPin = $state('');
  let statusMsg = $state('');
  let importing = $state(false);

  // Selected chat profile editor + add new endpoint state
  let editingId = $state<string | null>(null);
  let epName = $state('');
  let epUrl = $state('');
  let epModel = $state('');
  let epNote = $state('');
  let epSecretRef = $state('');
  let epSlot = $state('api_key_custom');
  let epKey = $state('');
  let epKeyLabel = $state('');
  let addingNew = $state(false);
  let testingEp = $state(false);
  let testEpResult = $state<{ ok: boolean; latencyMs: number; models: string[]; error?: string } | null>(null);
  let modelSearch = $state('');

  let filteredTestModels = $derived(
    modelSearch.trim()
      ? (testEpResult?.models ?? []).filter((m) => m.toLowerCase().includes(modelSearch.trim().toLowerCase()))
      : (testEpResult?.models ?? []),
  );

  function baseSlotOf(ref: string): string {
    const sep = ref.indexOf('::');
    return sep > 0 ? ref.slice(0, sep) : (ref || 'api_key_custom');
  }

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
    const saved = config?.user_notes;
    if (Array.isArray(saved?.items)) {
      userNotes = saved.items;
    } else if (typeof saved?.text === 'string' && saved.text.trim()) {
      userNotes = [{ id: 'default', title: 'Note 1', text: saved.text, updatedAt: new Date().toISOString() }];
    } else {
      userNotes = [];
    }
    if (!activeNoteId && userNotes[0]) activeNoteId = userNotes[0].id;
  });

  async function persistNotes(next: UserNote[], msg = 'Saved notes') {
    userNotes = next;
    await api.setConfig('user_notes', { items: next });
    statusMsg = msg;
    onRefresh();
  }

  function addNote() {
    const id = crypto.randomUUID();
    const note: UserNote = {
      id,
      title: `Note ${userNotes.length + 1}`,
      text: '',
      updatedAt: new Date().toISOString(),
    };
    activeNoteId = id;
    persistNotes([note, ...userNotes], 'Created note');
  }

  function saveActiveNote() {
    if (!activeNote) return;
    const next = userNotes.map((n) =>
      n.id === activeNote.id ? { ...n, updatedAt: new Date().toISOString() } : n,
    );
    persistNotes(next, `Saved ${activeNote.title || 'note'}`);
  }

  function deleteNote(id: string) {
    const next = userNotes.filter((n) => n.id !== id);
    if (activeNoteId === id) activeNoteId = next[0]?.id ?? null;
    persistNotes(next, 'Deleted note');
  }

  function startEditProfile(p: ModelProfile) {
    addingNew = false;
    editingId = editingId === p.id ? null : p.id;
    epName = p.name;
    epUrl = p.baseUrl;
    epModel = p.modelId;
    epNote = p.note ?? '';
    epSecretRef = p.secretKeyName || '';
    epSlot = baseSlotOf(p.secretKeyName || (p.providerType === 'openrouter' ? 'api_key_openrouter' : p.providerType === 'workers_ai' ? 'api_key_workers_ai' : 'api_key_custom'));
    epKey = '';
    epKeyLabel = '';
    testEpResult = null;
    modelSearch = '';
  }

  function startAddProfile() {
    editingId = null;
    addingNew = !addingNew;
    epName = '';
    epUrl = '';
    epModel = '';
    epNote = '';
    epSlot = 'api_key_custom';
    epSecretRef = '__new__';
    epKey = '';
    epKeyLabel = '';
    testEpResult = null;
    modelSearch = '';
  }

  async function testEndpoint(profileId?: string) {
    testingEp = true;
    testEpResult = null;
    modelSearch = '';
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
        note: epNote,
        secretKeyName: isNewKey ? epSlot : epSecretRef,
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
      note: epNote,
      ...(isNewKey
        ? (epKey.trim() ? { secretKeyName: epSlot, apiKey: epKey.trim(), apiKeyLabel: epKeyLabel.trim() || epName.trim() } : {})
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
      await api.addSecretEntry(mediaSlot, mediaKeyLabel.trim() || 'image-gen', mediaKey.trim());
      mediaKey = '';
      mediaKeyLabel = '';
    }
    statusMsg = 'Saved connection settings';
    onRefresh();
  }

  async function activateMediaKey(id: string) {
    await api.activateSecretEntry(mediaSlot, id);
    statusMsg = 'Switched active image gen key';
    onRefresh();
  }

  async function removeMediaKey(id: string) {
    await api.deleteSecretEntry(mediaSlot, id);
    statusMsg = 'Removed image gen key';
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

<div class="flex-1 min-h-0 min-w-0 flex flex-col md:flex-row bg-bg overflow-hidden">
  <!-- Settings Nav (horizontal strip on mobile, sidebar on desktop) -->
  <aside class="w-full md:w-64 shrink-0 bg-deep border-b md:border-b-0 md:border-r border-hairline p-2.5 md:p-4 flex md:flex-col gap-1 overflow-x-auto select-none">
    <div class="hidden md:block px-2.5 pb-2 text-xs font-medium text-text-muted">Profiles &amp; settings</div>
    {#each [['connections', 'Connections'], ['spells', 'Model spells'], ['personas', 'Personas'], ['notes', 'Notes'], ['data', 'Data & access']] as [id, label]}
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
  <div class="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 sm:px-8 md:px-12 py-4 sm:py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
    <div class="max-w-[820px] w-full min-w-0 space-y-5 sm:space-y-6">
      {#if statusMsg}
        <div class="px-3.5 py-2 rounded-lg bg-card border border-hairline text-xs font-mono text-live flex justify-between items-center">
          <span>{statusMsg}</span>
          <button type="button" onclick={() => (statusMsg = '')} class="text-text-muted hover:text-text">✕</button>
        </div>
      {/if}

      {#if subTab === 'connections'}
        <div>
          <h2 class="text-[22px] font-medium text-text">Connections</h2>
          <p class="text-[13.5px] text-text-sec mt-1">Each profile owns its own API key and endpoint.</p>
        </div>

        <div class="bg-card border border-hairline rounded-xl p-3.5 sm:p-5 space-y-4">
          <div>
            <div class="text-sm font-medium text-text">Colab gateway</div>
            <div class="text-xs text-text-muted">Powers chat routing, the GPU drawer, and automatic shutdown on exit</div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div class="md:col-span-3 space-y-1.5">
              <span class="text-xs text-text-sec block">Gateway URL</span>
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

        <div class="bg-card border border-hairline rounded-xl p-3.5 sm:p-5 space-y-3 min-w-0">
          <div class="flex items-center justify-between gap-2">
            <div class="text-sm font-medium text-text">Chat endpoints</div>
            <button type="button" onclick={startAddProfile} class="h-8 px-3 rounded-lg bg-raised border border-hairline text-xs text-text hover:bg-bg shrink-0">
              {addingNew ? 'Cancel' : '+ Add endpoint'}
            </button>
          </div>

          {#if addingNew}
            <div class="p-3.5 rounded-lg bg-bg border border-hairline space-y-2.5 text-xs">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input bind:value={epName} placeholder="Profile name (e.g. OpenRouter)" class="h-9 px-3 bg-card border border-hairline rounded-lg text-text outline-none" />
                <input bind:value={epModel} placeholder="Model ID (optional)" class="h-9 px-3 bg-card border border-hairline rounded-lg font-mono text-text outline-none" />
              </div>
              <input bind:value={epUrl} placeholder="Base URL (https://.../v1)" class="w-full h-9 px-3 bg-card border border-hairline rounded-lg font-mono text-text outline-none" />
              <div class="flex flex-col sm:flex-row gap-2">
                <input type="password" bind:value={epKey} placeholder="API key for this profile" class="w-full sm:flex-1 min-w-0 h-10 sm:h-9 px-3 bg-card border border-hairline rounded-lg font-mono text-text outline-none" />
                <div class="grid grid-cols-2 sm:flex gap-2 shrink-0">
                  <button type="button" disabled={testingEp} onclick={() => testEndpoint()} class="h-10 sm:h-9 px-3 rounded-lg bg-raised border border-hairline text-text hover:bg-card disabled:opacity-50 whitespace-nowrap">
                    {testingEp ? 'Testing…' : 'Test connection'}
                  </button>
                  <button type="button" onclick={saveProfileEdits} class="h-10 sm:h-9 px-4 rounded-lg bg-accent text-white font-medium whitespace-nowrap">Add</button>
                </div>
              </div>
              <textarea bind:value={epNote} rows="2" placeholder="Profile notes (e.g. favorite model IDs)" class="w-full p-2.5 bg-card border border-hairline rounded-lg font-mono text-[11px] text-text-sec outline-none"></textarea>
              {#if testEpResult}
                <div class="text-[11px] font-mono {testEpResult.ok ? 'text-live' : 'text-danger'} break-words">
                  {testEpResult.ok ? `OK · ${testEpResult.latencyMs} ms · ${testEpResult.models.length} models fetched` : testEpResult.error}
                </div>
                {#if testEpResult.ok && testEpResult.models.length > 0}
                  <div class="bg-card border border-hairline rounded-lg p-2 space-y-1.5">
                    <input
                      type="text"
                      bind:value={modelSearch}
                      placeholder="Search {testEpResult.models.length} models…"
                      class="w-full h-8 px-2.5 bg-bg border border-hairline rounded-md font-mono text-[11px] text-text outline-none focus:border-text-muted"
                    />
                    <div class="max-h-40 overflow-y-auto space-y-0.5">
                      {#each filteredTestModels.slice(0, 120) as m (m)}
                        <button
                          type="button"
                          onclick={() => (epModel = m)}
                          class="w-full text-left px-2 py-1 rounded font-mono text-[11px] truncate {epModel === m ? 'bg-raised text-text border border-hairline' : 'text-text-sec hover:bg-bg hover:text-text'}"
                        >
                          {m}
                        </button>
                      {/each}
                    </div>
                  </div>
                {/if}
              {/if}
            </div>
          {/if}

          <div class="space-y-1.5">
            {#each profiles as p (p.id)}
              {@const hasKey = hasSecretRef(p.secretKeyName)}
              {@const ownSlot = baseSlotOf(p.secretKeyName || (p.providerType === 'openrouter' ? 'api_key_openrouter' : p.providerType === 'workers_ai' ? 'api_key_workers_ai' : 'api_key_custom'))}
              {@const ownKeys = secretSlots[ownSlot] ?? []}
              <div class="rounded-lg border overflow-hidden min-w-0 {p.isActive ? 'bg-raised border-hairline' : 'bg-bg/40 border-[#292b30]'}">
                <div class="min-h-11 px-2.5 sm:px-3 py-1.5 flex items-center justify-between gap-2 min-w-0">
                  <button type="button" onclick={() => activate(p.id)} class="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 text-left">
                    <span class="w-1.5 h-1.5 rounded-full {p.isActive ? 'bg-live' : 'bg-text-muted'} shrink-0"></span>
                    <span class="text-[13.5px] {p.isActive ? 'text-text font-medium' : 'text-text-sec'} sm:w-28 sm:shrink-0 truncate">{p.name}</span>
                    <span class="text-xs font-mono text-text-muted truncate hidden sm:inline">{p.baseUrl || p.providerType}</span>
                  </button>
                  <div class="flex items-center gap-2 sm:gap-3 shrink-0 text-xs font-mono">
                    <span class="{hasKey ? 'text-live' : 'text-text-muted'} hidden sm:inline max-w-[140px] truncate" title={secretRefLabel(p.secretKeyName)}>
                      {hasKey ? (p.secretKeyName.includes('::') ? secretRefLabel(p.secretKeyName) : 'Key saved') : 'No key'}
                    </span>
                    <button type="button" onclick={() => startEditProfile(p)} class="px-2 py-1 rounded bg-bg/60 sm:bg-transparent border border-hairline sm:border-0 text-text-sec hover:text-text font-sans">
                      {editingId === p.id ? 'Close' : 'Edit'}
                    </button>
                  </div>
                </div>

                {#if editingId === p.id}
                  <div class="px-2.5 sm:px-3 pb-3 pt-2.5 border-t border-[#292b30] space-y-2.5 text-xs min-w-0">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input bind:value={epName} placeholder="Name" class="w-full min-w-0 h-10 sm:h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
                      <input bind:value={epModel} placeholder="Model ID (optional)" class="w-full min-w-0 h-10 sm:h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                    </div>
                    <input bind:value={epUrl} placeholder="Base URL (https://.../v1)" class="w-full min-w-0 h-10 sm:h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                    <div class="flex flex-col sm:flex-row gap-2 min-w-0">
                      <select
                        bind:value={epSecretRef}
                        aria-label="Profile API key"
                        class="w-full sm:flex-1 min-w-0 h-10 sm:h-8 px-2 bg-bg border border-hairline rounded-lg text-xs text-text outline-none"
                      >
                        <option value="">No API key</option>
                        {#each ownKeys as entry (entry.id)}
                          <option value={`${ownSlot}::${entry.id}`}>{entry.label}</option>
                        {/each}
                        <option value="__new__">+ Add new key…</option>
                      </select>
                      <div class="grid grid-cols-2 sm:flex gap-2 shrink-0">
                        <button type="button" disabled={testingEp} onclick={() => testEndpoint(p.id)} class="h-10 sm:h-8 px-3 rounded-lg bg-bg border border-hairline text-text hover:bg-card disabled:opacity-50 whitespace-nowrap">
                          {testingEp ? 'Testing…' : 'Test connection'}
                        </button>
                        <button type="button" onclick={saveProfileEdits} class="h-10 sm:h-8 px-3.5 rounded-lg bg-accent text-white font-medium whitespace-nowrap">Save</button>
                      </div>
                    </div>
                    {#if epSecretRef === '__new__'}
                      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input bind:value={epKeyLabel} placeholder="Key label (e.g. {p.name})" class="w-full min-w-0 h-10 sm:h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
                        <input type="password" bind:value={epKey} placeholder="Paste new API key" class="w-full min-w-0 sm:col-span-2 h-10 sm:h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
                      </div>
                    {/if}
                    <div class="space-y-1">
                      <span class="text-[11px] text-text-muted block">Profile notes</span>
                      <textarea bind:value={epNote} rows="3" placeholder="Notes or favorite model IDs…" class="w-full p-2 bg-bg border border-hairline rounded-lg font-mono text-[11px] text-text-sec leading-relaxed outline-none focus:border-text-muted"></textarea>
                    </div>
                    {#if testEpResult}
                      <div class="text-[11px] font-mono {testEpResult.ok ? 'text-live' : 'text-danger'} break-words">
                        {testEpResult.ok ? `OK · ${testEpResult.latencyMs} ms · ${testEpResult.models.length} models fetched` : testEpResult.error}
                      </div>
                      {#if testEpResult.ok && testEpResult.models.length > 0}
                        <div class="bg-bg border border-hairline rounded-lg p-2 space-y-1.5">
                          <input
                            type="text"
                            bind:value={modelSearch}
                            placeholder="Search {testEpResult.models.length} models…"
                            class="w-full h-8 px-2.5 bg-card border border-hairline rounded-md font-mono text-[11px] text-text outline-none focus:border-text-muted"
                          />
                          <div class="max-h-40 overflow-y-auto space-y-0.5">
                            {#each filteredTestModels.slice(0, 120) as m (m)}
                              <button
                                type="button"
                                onclick={() => (epModel = m)}
                                class="w-full text-left px-2 py-1 rounded font-mono text-[11px] truncate {epModel === m ? 'bg-raised text-text border border-hairline' : 'text-text-sec hover:bg-card hover:text-text'}"
                              >
                                {m}
                              </button>
                            {/each}
                          </div>
                        </div>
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
            <div class="text-xs text-text-muted">HF Space / Gradio URL and its keys (falls back to GATEWAY_API_KEY for Colab)</div>
          </div>
          <div class="space-y-1.5">
            <span class="text-xs text-text-sec block">Endpoint URL</span>
            <input bind:value={mediaUrl} placeholder="HF Space URL or Colab gateway" class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none focus:border-text-muted" />
          </div>

          {#if (secretSlots[mediaSlot] ?? []).length > 0}
            <div class="space-y-1 pt-1">
              <div class="text-[11px] font-mono text-text-muted">Saved keys ({mediaSlot})</div>
              {#each secretSlots[mediaSlot] ?? [] as entry (entry.id)}
                <div class="h-8 px-3 rounded-lg flex items-center justify-between gap-2 text-xs {entry.active ? 'bg-raised border border-hairline' : 'bg-bg/50 border border-[#292b30]'}">
                  <button type="button" onclick={() => activateMediaKey(entry.id)} class="flex items-center gap-2 min-w-0 flex-1 text-left">
                    <span class="w-1.5 h-1.5 rounded-full {entry.active ? 'bg-live' : 'bg-text-muted'} shrink-0"></span>
                    <span class="{entry.active ? 'text-text font-medium' : 'text-text-sec'} truncate">{entry.label}</span>
                  </button>
                  <div class="flex items-center gap-3 text-[11px] shrink-0">
                    <span class="font-mono {entry.active ? 'text-live' : 'text-text-muted'}">{entry.active ? 'Active' : 'Use'}</span>
                    <button type="button" onclick={() => removeMediaKey(entry.id)} class="text-text-muted hover:text-danger">Delete</button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
            <input bind:value={mediaKeyLabel} placeholder="New key label (optional)" class="h-8 px-2.5 bg-bg border border-hairline rounded-lg text-text outline-none" />
            <input type="password" bind:value={mediaKey} placeholder="Paste new image gen API key" class="sm:col-span-2 h-8 px-2.5 bg-bg border border-hairline rounded-lg font-mono text-text outline-none" />
          </div>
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
              <div class="flex items-center justify-between gap-2 min-w-0">
                <span class="text-sm font-medium text-text shrink-0">{p.name}</span>
                <span class="text-xs font-mono text-text-muted truncate min-w-0">{p.modelId || p.providerType}</span>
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
      {:else if subTab === 'notes'}
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-[22px] font-medium text-text">Notes</h2>
            <p class="text-[13.5px] text-text-sec mt-1">Multiple personal notes saved locally in your database.</p>
          </div>
          <button type="button" onclick={addNote} class="h-9 px-3.5 rounded-lg bg-raised border border-hairline text-xs font-medium text-text hover:bg-card shrink-0">
            + New note
          </button>
        </div>

        {#if userNotes.length === 0}
          <div class="bg-card border border-hairline rounded-xl p-6 text-center text-xs text-text-muted">
            No notes yet. Click <strong>+ New note</strong> to create one.
          </div>
        {:else}
          <div class="flex flex-col sm:flex-row gap-3 min-w-0">
            <div class="sm:w-52 shrink-0 flex sm:flex-col gap-1 overflow-x-auto sm:overflow-visible">
              {#each userNotes as note (note.id)}
                <button
                  type="button"
                  onclick={() => (activeNoteId = note.id)}
                  class="shrink-0 sm:w-full px-3 py-2 rounded-lg text-left text-xs transition-colors border {activeNote?.id === note.id ? 'bg-raised border-hairline text-text font-medium' : 'bg-card/50 border-[#292b30] text-text-sec hover:text-text hover:bg-card'}"
                >
                  <div class="truncate">{note.title || 'Untitled'}</div>
                </button>
              {/each}
            </div>

            {#if activeNote}
              <div class="flex-1 min-w-0 bg-card border border-hairline rounded-xl p-3.5 sm:p-4 space-y-3">
                <div class="flex items-center gap-2">
                  <input
                    type="text"
                    value={activeNote.title}
                    oninput={(e) => {
                      const val = e.currentTarget.value;
                      userNotes = userNotes.map((n) => (n.id === activeNote.id ? { ...n, title: val } : n));
                    }}
                    placeholder="Note title"
                    class="flex-1 min-w-0 h-9 px-3 bg-bg border border-hairline rounded-lg text-sm font-medium text-text outline-none focus:border-text-muted"
                  />
                  <button
                    type="button"
                    onclick={() => deleteNote(activeNote.id)}
                    class="h-9 px-3 rounded-lg bg-bg border border-danger/40 text-xs text-danger hover:bg-danger/10 shrink-0"
                  >
                    Delete
                  </button>
                </div>
                <textarea
                  value={activeNote.text}
                  oninput={(e) => {
                    const val = e.currentTarget.value;
                    userNotes = userNotes.map((n) => (n.id === activeNote.id ? { ...n, text: val } : n));
                  }}
                  rows="12"
                  placeholder="Prompts, reminders, model notes…"
                  class="w-full p-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text leading-relaxed outline-none focus:border-text-muted"
                ></textarea>
                <div class="flex justify-end">
                  <button type="button" onclick={saveActiveNote} class="h-9 px-5 rounded-lg bg-accent text-white text-xs font-medium hover:brightness-110">
                    Save note
                  </button>
                </div>
              </div>
            {/if}
          </div>
        {/if}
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
          <div class="flex flex-col sm:flex-row gap-2">
            <input type="password" bind:value={lanPin} placeholder="Enter PIN (or blank to disable)" class="w-full sm:flex-1 min-w-0 h-10 sm:h-9 px-3 bg-bg border border-hairline rounded-lg font-mono text-xs text-text outline-none" />
            <button type="button" onclick={savePin} class="h-10 sm:h-9 px-4 rounded-lg bg-accent text-white text-xs font-medium shrink-0">Update PIN</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>
