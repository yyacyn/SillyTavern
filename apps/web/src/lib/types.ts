import type { ChatViewMode, PromptBlock } from '@silliertavern/shared';

export type { ChatViewMode, PromptBlock };

export interface MediaAsset {
  id: string;
  characterId: string | null;
  filePath: string;
  mimeType: string;
  kind: string;
  prompt: string | null;
  createdAt: string;
  character?: { id: string; name: string } | null;
}

export interface CharacterSummary {
  id: string;
  name: string;
  avatarPath: string | null;
  chatAvatarPath: string | null;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  mesExample?: string;
  systemPrompt: string;
  creatorNotes?: string;
  extraJson?: string;
  createdAt?: string;
  lastChatAt?: string | null;
  _count?: { chatMembers: number; mediaAssets: number };
  mediaAssets?: MediaAsset[];
  lorebooks?: Array<{ lorebookId: string; lorebook: LorebookSummary }>;
}

export interface Swipe {
  id: string;
  messageId: string;
  swipeIdx: number;
  content: string;
  reasoning: string | null;
  modelName: string | null;
  mediaPathsJson: string;
  createdAt: string;
}

export interface Message {
  id: string;
  chatId: string;
  role: 'user' | 'assistant' | 'system';
  speakerId: string | null;
  speakerName: string;
  activeSwipeIdx: number;
  sortOrder: number;
  createdAt: string;
  swipes: Swipe[];
}

export interface ChatMember {
  id: string;
  chatId: string;
  characterId: string;
  muted: boolean;
  sortOrder: number;
  character: CharacterSummary;
}

export interface ChatSummary {
  id: string;
  title: string;
  isGroup: boolean;
  parentChatId: string | null;
  updatedAt: string;
  members: ChatMember[];
  _count?: { messages: number; branches: number };
}

export interface ChatDetail extends ChatSummary {
  groupSettingsJson: string;
  branches: Array<{ id: string; title: string; branchFromMsgId: string | null; updatedAt: string }>;
  messages: Message[];
}

export interface Preset {
  id: string;
  name: string;
  temperature: number;
  topP: number;
  minP: number;
  topK: number;
  repPen: number;
  presencePen: number;
  dryMultiplier: number;
  reasoningEffort: 'off' | 'low' | 'on';
  maxTokens: number;
  contextSize: number;
  promptBlocksJson: string;
  stopStringsJson: string;
  extraBodyJson: string;
}

export interface ModelProfile {
  id: string;
  name: string;
  providerType: string;
  baseUrl: string;
  secretKeyName: string;
  modelId: string;
  colabModelKey: string | null;
  modelSpell: string;
  note?: string;
  presetId: string | null;
  isActive: boolean;
  preset: Preset | null;
}

export interface Persona {
  id: string;
  name: string;
  avatarPath: string | null;
  description: string;
  isDefault: boolean;
}

export interface MatchedLore {
  id: string;
  lorebookName: string;
  title: string;
  matchedKey: string;
  position: string;
}

export interface LorebookSummary {
  id: string;
  name: string;
  isGlobal: boolean;
  _count?: { entries: number };
}

export interface GpuStatus {
  configured: boolean;
  online: boolean;
  locked?: boolean;
  unauthorized?: boolean;
  endpoint?: string;
  llm?: string | null;
  media?: string | null;
  busy?: boolean;
  busyLabel?: string | null;
  lastError?: string | null;
  error?: string;
  gpu?: { name: string; used_mb: number; total_mb: number } | null;
  availableLlms?: Array<{ key: string; description: string; vram_gb?: number; has_vision?: boolean }>;
  availableMedia?: Array<{ key: string; description: string; kind: string }>;
}
