<script lang="ts">
  import { api, streamGenerate } from './lib/api';
  import type {
    CharacterSummary,
    ChatDetail,
    ChatSummary,
    ChatViewMode,
    GpuStatus,
    LorebookSummary,
    MatchedLore,
    MediaAsset,
    ModelProfile,
    Persona,
    Preset,
  } from './lib/types';
  import TopBar from './components/TopBar.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import ChatView from './components/ChatView.svelte';
  import InspectorPane from './components/InspectorPane.svelte';
  import ProfilesView from './components/ProfilesView.svelte';
  import LandingView from './components/LandingView.svelte';
  import GpuDrawer from './components/GpuDrawer.svelte';
  import ImageStudio from './components/ImageStudio.svelte';
  import ImagineModal from './components/ImagineModal.svelte';
  import SummaryModal from './components/SummaryModal.svelte';

  let activeSection = $state<'home' | 'chat' | 'studio' | 'profiles'>('home');
  let viewMode = $state<ChatViewMode>((localStorage.getItem('st_view_mode') as ChatViewMode) || 'studio');
  let sidebarOpen = $state(typeof window !== 'undefined' ? window.innerWidth >= 768 : true);
  let inspectorOpen = $state(typeof window !== 'undefined' ? window.innerWidth >= 1100 : true);
  let searchQuery = $state('');

  let characters = $state<CharacterSummary[]>([]);
  let recentChats = $state<ChatSummary[]>([]);
  let groupChats = $state<ChatSummary[]>([]);
  let lorebooks = $state<LorebookSummary[]>([]);
  let profiles = $state<ModelProfile[]>([]);
  let presets = $state<Preset[]>([]);
  let personas = $state<Persona[]>([]);
  let appConfig = $state<Record<string, any>>({});
  let secrets = $state<Record<string, boolean>>({});
  let secretSlots = $state<Record<string, Array<{ id: string; label: string; active: boolean }>>>({});

  let activeCharacter = $state<CharacterSummary | null>(null);
  let activeGallery = $state<MediaAsset[]>([]);
  let activeChat = $state<ChatDetail | null>(null);
  let matchedLore = $state<MatchedLore[]>([]);
  let estimatedTokens = $state(0);
  let chatLoading = $state(false);
  let navSeq = 0;

  let isGenerating = $state(false);
  let regeneratingMessageId = $state<string | null>(null);
  let streamingText = $state('');
  let streamingModel = $state('');
  let streamingSpeaker = $state('');
  let abortCtrl: AbortController | null = null;

  let groupModalOpen = $state(false);
  let groupTitle = $state('');
  let groupMemberIds = $state<string[]>([]);
  let gpuDrawerOpen = $state(false);
  let gpuStatus = $state<GpuStatus | null>(null);
  let studioInitialMode = $state<'scene' | 'sheet'>('scene');
  let imagineModalOpen = $state(false);
  let imagineHint = $state('');
  let imagineInitialMode = $state<'now' | 'scenario'>('scenario');
  let imagineSourceMessage = $state('');
  let imagineInitialPrompt = $state('');
  let imagineRegenerateMsgId = $state<string | null>(null);
  let imagineOriginPath = $state<string | null>(null);
  let summaryModalOpen = $state(false);
  let lightboxUrl = $state<string | null>(null);
  let errorToast = $state('');
  let sidebarRef: Sidebar | undefined = $state();

  let activeProfile = $derived(profiles.find((p) => p.isActive) ?? profiles[0] ?? null);
  let activePreset = $derived(activeProfile?.preset ?? presets[0] ?? null);

  function showToast(msg: string) {
    errorToast = msg;
    setTimeout(() => {
      if (errorToast === msg) errorToast = '';
    }, 3500);
  }

  async function bootstrap() {
    const [chars, chatsAll, groups, books, profBundle] = await Promise.all([
      api.characters(),
      api.chats(),
      api.chats({ isGroup: true }),
      api.lorebooks(),
      api.profilesBundle(),
    ]);
    characters = chars;
    recentChats = chatsAll;
    groupChats = groups;
    lorebooks = books;
    profiles = profBundle.profiles;
    presets = profBundle.presets;
    personas = profBundle.personas;
    appConfig = profBundle.config;
    secrets = profBundle.secrets;
    secretSlots = profBundle.secretSlots ?? {};
    refreshGpuStatus();
  }

  async function refreshGpuStatus() {
    try {
      gpuStatus = await api.gpuStatus();
    } catch {
      gpuStatus = null;
    }
  }

  $effect(() => {
    const ms = gpuDrawerOpen || gpuStatus?.busy ? 3000 : 20000;
    const id = setInterval(() => {
      if (!document.hidden) refreshGpuStatus();
    }, ms);
    return () => clearInterval(id);
  });

  async function selectCharacter(ch: CharacterSummary) {
    const seq = ++navSeq;
    activeSection = 'chat';
    activeCharacter = ch;
    activeChat = null;
    activeGallery = [];
    matchedLore = [];
    estimatedTokens = 0;
    chatLoading = true;
    if (window.innerWidth < 768 || viewMode === 'split_character' || viewMode === 'story') sidebarOpen = false;
    try {
      const [full, existingChats] = await Promise.all([
        api.character(ch.id),
        api.chats({ characterId: ch.id }),
      ]);
      if (seq !== navSeq) return;
      activeCharacter = full;
      activeGallery = full.mediaAssets ?? [];

      const nonGroup = existingChats.find((c) => !c.isGroup);
      const chatId = nonGroup ? nonGroup.id : (await api.createChat({ characterIds: [ch.id] })).id;
      if (seq !== navSeq) return;
      const detail = await api.chat(chatId);
      if (seq !== navSeq) return;
      activeChat = detail;
    } catch (e: any) {
      if (seq === navSeq) showToast(e?.message ?? 'Failed to open character chat');
    } finally {
      if (seq === navSeq) chatLoading = false;
    }
  }

  async function selectChat(chatId: string) {
    const seq = ++navSeq;
    activeSection = 'chat';
    activeChat = null;
    matchedLore = [];
    estimatedTokens = 0;
    chatLoading = true;
    if (window.innerWidth < 768 || viewMode === 'split_character' || viewMode === 'story') sidebarOpen = false;
    try {
      const detail = await api.chat(chatId);
      if (seq !== navSeq) return;
      activeChat = detail;
      const primaryChar = detail.members[0]?.character;
      if (primaryChar) {
        activeCharacter = primaryChar;
        activeGallery = [];
        const full = await api.character(primaryChar.id);
        if (seq !== navSeq) return;
        activeCharacter = full;
        activeGallery = full.mediaAssets ?? [];
      }
    } catch (e: any) {
      if (seq === navSeq) showToast(e?.message ?? 'Failed to open chat');
    } finally {
      if (seq === navSeq) chatLoading = false;
    }
  }

  async function startNewChat(greetingIdx = 0) {
    if (!activeCharacter) return;
    try {
      const idx = typeof greetingIdx === 'number' ? greetingIdx : 0;
      // If current 1:1 chat is untouched (only the opening greeting) and already has that swipe, switch in place instead of spawning duplicate chats
      if (
        activeChat &&
        !activeChat.isGroup &&
        activeChat.members[0]?.characterId === activeCharacter.id &&
        activeChat.messages.length === 1 &&
        activeChat.messages[0].role === 'assistant' &&
        idx < activeChat.messages[0].swipes.length
      ) {
        await api.updateMessage(activeChat.messages[0].id, { activeSwipeIdx: idx });
        activeChat = await api.chat(activeChat.id);
        activeSection = 'chat';
        if (viewMode !== 'studio' || window.innerWidth < 1024) inspectorOpen = false;
        showToast(`Switched to greeting #${idx + 1}`);
        return;
      }
      const created = await api.createChat({ characterIds: [activeCharacter.id], greetingIdx: idx });
      activeChat = await api.chat(created.id);
      recentChats = await api.chats();
      activeSection = 'chat';
      if (viewMode !== 'studio' || window.innerWidth < 1024) inspectorOpen = false;
      showToast(idx > 0 ? `Started new chat with greeting #${idx + 1}` : 'Started new chat');
    } catch (e: any) {
      showToast(e?.message ?? 'Failed to start chat');
    }
  }

  async function runGeneration(opts: { regenerateMessageId?: string; speakerId?: string } = {}) {
    if (!activeChat || isGenerating) return;
    isGenerating = true;
    regeneratingMessageId = opts.regenerateMessageId ?? null;
    streamingText = '';
    streamingModel = '';
    streamingSpeaker = '';
    abortCtrl = new AbortController();

    try {
      await streamGenerate(
        activeChat.id,
        opts,
        {
          onContext: (info) => {
            matchedLore = info.matchedLore;
            estimatedTokens = info.estimatedTokens;
            streamingSpeaker = info.speakerName;
          },
          onMeta: (m) => (streamingModel = m),
          onToken: (t) => (streamingText += t),
          onDone: async () => {
            if (activeChat) activeChat = await api.chat(activeChat.id);
          },
          onError: (err) => showToast(err),
        },
        abortCtrl.signal,
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') showToast(err?.message ?? 'Generation failed');
    } finally {
      isGenerating = false;
      regeneratingMessageId = null;
      abortCtrl = null;
    }
  }

  async function handleSend(text: string, images: string[]) {
    if (!activeChat) return;
    const defaultPersona = personas.find((p) => p.isDefault) ?? personas[0];
    await api.addMessage(activeChat.id, {
      content: text,
      role: 'user',
      speakerName: defaultPersona?.name || 'You',
      images,
    });
    activeChat = await api.chat(activeChat.id);
    await runGeneration();
  }

  async function handleEditMessage(msgId: string, content: string) {
    await api.updateMessage(msgId, { content });
    if (activeChat) activeChat = await api.chat(activeChat.id);
  }

  async function handleDeleteMessage(msgId: string) {
    const res = await api.deleteMessage(msgId);
    if (activeChat) activeChat = await api.chat(activeChat.id);
    if (res.deletedMedia && activeCharacter) {
      const full = await api.character(activeCharacter.id);
      activeCharacter = full;
      activeGallery = full.mediaAssets ?? [];
    }
  }

  async function handleDeleteSwipe(msgId: string, swipeIdx: number) {
    const res = await api.deleteSwipe(msgId, swipeIdx);
    if (activeChat) activeChat = await api.chat(activeChat.id);
    if (res.deletedMedia && activeCharacter) {
      const full = await api.character(activeCharacter.id);
      activeCharacter = full;
      activeGallery = full.mediaAssets ?? [];
    }
    showToast(res.deletedMessage ? 'Deleted message' : 'Deleted swipe');
  }

  async function handleSwipeMessage(msgId: string, nextIdx: number) {
    await api.updateMessage(msgId, { activeSwipeIdx: nextIdx });
    if (activeChat) activeChat = await api.chat(activeChat.id);
  }

  async function handleBranchMessage(msgId: string) {
    if (!activeChat) return;
    const child = await api.branchChat(activeChat.id, msgId);
    activeChat = await api.chat(child.id);
    showToast(`Created branch: ${child.title}`);
  }

  async function handleToggleMute(characterId: string) {
    if (!activeChat) return;
    await api.updateChat(activeChat.id, { toggleMuteCharacterId: characterId });
    activeChat = await api.chat(activeChat.id);
  }

  async function handleSetAvatar(filePath: string, targetCharId?: string) {
    const id = targetCharId || activeCharacter?.id;
    if (!id) return;
    await api.setCharacterAvatar(id, filePath);
    const chars = await api.characters();
    characters = chars;
    if (activeCharacter?.id === id) {
      const full = await api.character(id);
      activeCharacter = full;
      activeGallery = full.mediaAssets ?? [];
      if (activeChat) {
        activeChat = await api.chat(activeChat.id);
      }
    }
    showToast('Updated character avatar');
  }

  async function handleCreateGroup() {
    if (groupMemberIds.length < 2) {
      showToast('Pick at least 2 characters for a group chat');
      return;
    }
    const created = await api.createChat({
      characterIds: groupMemberIds,
      title: groupTitle.trim() || undefined,
      isGroup: true,
    });
    groupModalOpen = false;
    groupTitle = '';
    groupMemberIds = [];
    groupChats = await api.chats({ isGroup: true });
    await selectChat(created.id);
  }

  function changeViewMode(m: ChatViewMode) {
    viewMode = m;
    if (m === 'split_character' || m === 'story') sidebarOpen = false;
    if (m !== 'studio') inspectorOpen = false;
    localStorage.setItem('st_view_mode', m);
  }

  $effect(() => {
    bootstrap().catch((e) => showToast(e.message));
  });

  function handleGlobalKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (lightboxUrl) lightboxUrl = null;
      else if (gpuDrawerOpen) gpuDrawerOpen = false;
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      sidebarOpen = true;
      sidebarRef?.focusSearch();
    }
  }

  function handleGlobalClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (target instanceof HTMLImageElement && target.classList.contains('chat-zoomable') && target.src) {
      lightboxUrl = target.src;
    }
  }
</script>

<svelte:window onkeydown={handleGlobalKey} onclick={handleGlobalClick} />

<div class="h-dvh w-screen flex flex-col overflow-hidden bg-deep text-text pt-[env(safe-area-inset-top)]">
  <TopBar
    {activeSection}
    {profiles}
    {activeProfile}
    colabGatewayUrl={appConfig?.colab_gateway_url?.url ?? ''}
    {gpuStatus}
    {sidebarOpen}
    {inspectorOpen}
    onSelectSection={(s) => (activeSection = s)}
    onOpenGpuDrawer={() => {
      gpuDrawerOpen = true;
      refreshGpuStatus();
    }}
    onActivateProfile={async (id) => {
      await api.activateProfile(id);
      await bootstrap();
      showToast('Switched active profile');
    }}
    onSelectModel={async (profileId, modelId) => {
      await api.updateProfile(profileId, { modelId });
      await bootstrap();
      showToast(`Model set to ${modelId}`);
    }}
    onToggleSidebar={() => (sidebarOpen = !sidebarOpen)}
    onToggleInspector={() => (inspectorOpen = !inspectorOpen)}
  />

  <div class="flex-1 flex min-h-0">
    {#if activeSection === 'home'}
      <LandingView
        {characters}
        {recentChats}
        onSelectCharacter={selectCharacter}
        onSelectChat={selectChat}
        onOpenNewGroup={() => (groupModalOpen = true)}
      />
    {:else if activeSection === 'profiles'}
      <ProfilesView
        {profiles}
        {personas}
        config={appConfig}
        {secrets}
        {secretSlots}
        onRefresh={bootstrap}
      />
    {:else if activeSection === 'studio'}
      <ImageStudio
        {characters}
        {activeCharacter}
        initialMode={studioInitialMode}
        mediaEndpointUrl={appConfig?.media_endpoint_url?.url ?? ''}
        colabEndpointUrl={appConfig?.colab_gateway_url?.url ?? ''}
        colabMediaActive={Boolean(gpuStatus?.media)}
        onSetAvatar={handleSetAvatar}
        onMediaChanged={async () => {
          if (activeCharacter) {
            const full = await api.character(activeCharacter.id);
            activeCharacter = full;
            activeGallery = full.mediaAssets ?? [];
          }
        }}
        onZoom={(url) => (lightboxUrl = url)}
        onToast={showToast}
      />
    {:else}
      {#if sidebarOpen}
        {@const overlaySidebar = viewMode === 'split_character' || viewMode === 'story'}
        <button
          type="button"
          aria-label="Close sidebar"
          onclick={() => (sidebarOpen = false)}
          class="fixed inset-0 top-[calc(3.5rem+env(safe-area-inset-top))] bg-black/60 z-30 {overlaySidebar ? '' : 'md:hidden'}"
        ></button>
        <div class="fixed inset-y-0 top-[calc(3.5rem+env(safe-area-inset-top))] left-0 z-40 flex {overlaySidebar ? '' : 'md:static md:z-auto'}">
          <Sidebar
            bind:this={sidebarRef}
            {characters}
            {groupChats}
            activeCharacterId={activeCharacter?.id ?? null}
            {activeChat}
            {searchQuery}
            onSearchChange={(q) => (searchQuery = q)}
            onSelectCharacter={selectCharacter}
            onSelectChat={selectChat}
            onOpenNewGroup={() => (groupModalOpen = true)}
          />
        </div>
      {/if}

      <ChatView
        chat={activeChat}
        {activeCharacter}
        gallery={activeGallery}
        {viewMode}
        {chatLoading}
        {isGenerating}
        {regeneratingMessageId}
        {streamingText}
        {streamingModel}
        {streamingSpeaker}
        {estimatedTokens}
        contextSize={activePreset?.contextSize ?? 16384}
        onChangeViewMode={changeViewMode}
        onSend={handleSend}
        onStop={() => abortCtrl?.abort()}
        onEditMessage={handleEditMessage}
        onDeleteMessage={handleDeleteMessage}
        onDeleteSwipe={handleDeleteSwipe}
        onSwipeMessage={handleSwipeMessage}
        onRegenerateMessage={(id) => runGeneration({ regenerateMessageId: id })}
        onBranchMessage={handleBranchMessage}
        onTriggerGroupSpeaker={(charId) => runGeneration({ speakerId: charId })}
        onToggleMuteMember={handleToggleMute}
        onSetCharacterAvatar={handleSetAvatar}
        onNewChat={() => startNewChat(0)}
        onOpenImagine={(opts) => {
          imagineHint = opts?.hint ?? '';
          imagineInitialMode = opts?.mode ?? 'scenario';
          imagineSourceMessage = opts?.sourceMessage ?? '';
          imagineInitialPrompt = opts?.initialPrompt ?? '';
          imagineRegenerateMsgId = opts?.regenerateMessageId ?? null;
          imagineOriginPath = opts?.originImagePath ?? null;
          imagineModalOpen = true;
        }}
        onRegenerateImage={(msgId, savedPrompt, originImagePath) => {
          imagineHint = '';
          imagineInitialMode = 'now';
          imagineSourceMessage = '';
          imagineInitialPrompt = savedPrompt;
          imagineRegenerateMsgId = msgId;
          imagineOriginPath = originImagePath ?? null;
          imagineModalOpen = true;
        }}
      />

      {#if inspectorOpen}
        {@const overlayInspector = viewMode !== 'studio'}
        <button
          type="button"
          aria-label="Close inspector"
          onclick={() => (inspectorOpen = false)}
          class="fixed inset-0 top-[calc(3.5rem+env(safe-area-inset-top))] bg-black/60 z-30 {overlayInspector ? '' : 'lg:hidden'}"
        ></button>
        <div class="fixed inset-y-0 top-[calc(3.5rem+env(safe-area-inset-top))] right-0 z-40 flex {overlayInspector ? '' : 'lg:static lg:z-auto'}">
          <InspectorPane
            character={activeCharacter}
            chat={activeChat}
            gallery={activeGallery}
            {activeProfile}
            {activePreset}
            {matchedLore}
            {lorebooks}
            onSaveSpell={async (spell) => {
              if (!activeProfile) return;
              await api.updateProfile(activeProfile.id, { modelSpell: spell });
              await bootstrap();
            }}
            onSavePreset={async (patch) => {
              if (!activePreset) return;
              await api.updatePreset(activePreset.id, patch);
              await bootstrap();
            }}
            onSetAvatar={handleSetAvatar}
            onSaveCharacter={async (patch) => {
              if (!activeCharacter) return;
              await api.updateCharacter(activeCharacter.id, patch);
              const [full, chars] = await Promise.all([api.character(activeCharacter.id), api.characters()]);
              activeCharacter = full;
              characters = chars;
              showToast('Saved character card');
            }}
            onDeleteCharacter={async () => {
              if (!activeCharacter) return;
              const removedName = activeCharacter.name;
              await api.deleteCharacter(activeCharacter.id);
              activeCharacter = null;
              activeChat = null;
              activeGallery = [];
              activeSection = 'home';
              await bootstrap();
              showToast(`Removed ${removedName}`);
            }}
            onAddCharacterMedia={async (payload) => {
              if (!activeCharacter) return;
              await api.addCharacterMedia(activeCharacter.id, payload);
              const full = await api.character(activeCharacter.id);
              activeCharacter = full;
              activeGallery = full.mediaAssets ?? [];
              showToast('Added media to character stage');
            }}
            onStartChatWithGreeting={(idx) => startNewChat(idx)}
            onToggleLorebookLink={async (lorebookId, shouldLink) => {
              if (!activeCharacter) return;
              if (shouldLink) await api.linkLorebook(activeCharacter.id, lorebookId);
              else await api.unlinkLorebook(activeCharacter.id, lorebookId);
              activeCharacter = await api.character(activeCharacter.id);
            }}
            onAutolinkLorebooks={async () => {
              if (!activeCharacter) return;
              const res = await api.autolinkLorebooks(activeCharacter.id);
              activeCharacter = await api.character(activeCharacter.id);
              showToast(res.linked.length > 0 ? `Linked: ${res.linked.join(', ')}` : 'No matching lorebook found');
            }}
            onToggleLorebookGlobal={async (lorebookId, isGlobal) => {
              await api.updateLorebook(lorebookId, { isGlobal });
              lorebooks = await api.lorebooks();
            }}
            onOpenStudio={(mode) => {
              studioInitialMode = mode;
              activeSection = 'studio';
            }}
            onOpenSummary={() => (summaryModalOpen = true)}
            onClose={() => (inspectorOpen = false)}
          />
        </div>
      {/if}
    {/if}
  </div>
</div>

<!-- New Group Chat Modal -->
{#if groupModalOpen}
  <div class="fixed inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center z-50 p-4">
    <div class="w-full max-w-md bg-card border border-hairline rounded-2xl p-6 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-medium text-text">New group chat</h3>
        <button type="button" onclick={() => (groupModalOpen = false)} class="text-text-muted hover:text-text">✕</button>
      </div>
      <input
        bind:value={groupTitle}
        placeholder="Group title (optional)"
        class="w-full h-9 px-3 bg-bg border border-hairline rounded-lg text-sm text-text outline-none"
      />
      <div class="max-h-60 overflow-y-auto space-y-1">
        {#each characters as ch (ch.id)}
          {@const checked = groupMemberIds.includes(ch.id)}
          <label class="flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-bg cursor-pointer text-sm">
            <span class="text-text truncate">{ch.name}</span>
            <input
              type="checkbox"
              {checked}
              onchange={() => {
                groupMemberIds = checked
                  ? groupMemberIds.filter((id) => id !== ch.id)
                  : [...groupMemberIds, ch.id];
              }}
              class="accent-[#5865f2]"
            />
          </label>
        {/each}
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" onclick={() => (groupModalOpen = false)} class="h-9 px-4 rounded-lg bg-raised text-xs text-text-sec hover:text-text">Cancel</button>
        <button type="button" onclick={handleCreateGroup} class="h-9 px-4 rounded-lg bg-accent text-white text-xs font-medium">Create group</button>
      </div>
    </div>
  </div>
{/if}

{#if lightboxUrl}
  <div
    role="dialog"
    aria-label="Image preview"
    tabindex="-1"
    onclick={() => (lightboxUrl = null)}
    onkeydown={(e) => e.key === 'Escape' && (lightboxUrl = null)}
    class="fixed inset-0 bg-black/85 backdrop-blur-xs flex items-center justify-center z-50 p-4 cursor-zoom-out"
  >
    <img
      src={lightboxUrl}
      alt="Full preview"
      referrerpolicy="no-referrer"
      class="max-w-[94vw] max-h-[92vh] rounded-xl border border-hairline object-contain shadow-2xl"
    />
    <a
      href={lightboxUrl}
      target="_blank"
      rel="noopener noreferrer"
      onclick={(e) => e.stopPropagation()}
      class="fixed top-4 right-14 px-3 py-1.5 rounded-lg bg-card/90 border border-hairline text-xs text-text-sec hover:text-text"
    >
      Open original
    </a>
    <button
      type="button"
      onclick={() => (lightboxUrl = null)}
      class="fixed top-4 right-4 w-8 h-8 rounded-lg bg-card/90 border border-hairline text-sm text-text-sec hover:text-text"
    >
      ✕
    </button>
  </div>
{/if}

<GpuDrawer
  open={gpuDrawerOpen}
  status={gpuStatus}
  onClose={() => (gpuDrawerOpen = false)}
  onStatusChange={refreshGpuStatus}
  onProfileActivated={bootstrap}
  onOpenConnections={() => (activeSection = 'profiles')}
/>

<ImagineModal
  open={imagineModalOpen}
  chatId={activeChat?.id ?? null}
  character={activeCharacter}
  gallery={activeGallery}
  initialHint={imagineHint}
  initialMode={imagineInitialMode}
  sourceMessage={imagineSourceMessage}
  initialPrompt={imagineInitialPrompt}
  regenerateMessageId={imagineRegenerateMsgId}
  originImagePath={imagineOriginPath}
  mediaEndpointUrl={appConfig?.media_endpoint_url?.url ?? ''}
  colabEndpointUrl={appConfig?.colab_gateway_url?.url ?? ''}
  onClose={() => (imagineModalOpen = false)}
  onGenerated={async () => {
    if (activeChat) activeChat = await api.chat(activeChat.id);
    if (activeCharacter) {
      const full = await api.character(activeCharacter.id);
      activeCharacter = full;
      activeGallery = full.mediaAssets ?? [];
    }
    recentChats = await api.chats();
    showToast(imagineRegenerateMsgId ? 'Added new image swipe' : 'Inserted generated scene into chat');
  }}
/>

<SummaryModal
  open={summaryModalOpen}
  chat={activeChat}
  {profiles}
  summarySettings={appConfig?.summary_settings ?? {}}
  onClose={() => (summaryModalOpen = false)}
  onUpdated={async (msg) => {
    if (activeChat) activeChat = await api.chat(activeChat.id);
    showToast(msg);
  }}
  onSettingsSaved={async () => {
    const bundle = await api.profilesBundle();
    appConfig = bundle.config;
  }}
/>

{#if errorToast}
  <div class="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 bg-raised border border-hairline px-4 py-2 rounded-lg text-xs text-text shadow-xl z-50 max-w-[92vw] truncate">
    {errorToast}
  </div>
{/if}
