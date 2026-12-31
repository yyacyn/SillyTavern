import { z } from 'zod';

export const ChatViewModeSchema = z.enum([
  'studio',
  'split_character',
  'visual_novel',
  'story',
  'compact',
]);
export type ChatViewMode = z.infer<typeof ChatViewModeSchema>;

export const ReasoningEffortSchema = z.enum(['off', 'low', 'on']);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const PromptBlockSchema = z.object({
  id: z.string(),
  label: z.string(),
  enabled: z.boolean().default(true),
});
export type PromptBlock = z.infer<typeof PromptBlockSchema>;

export const DEFAULT_PROMPT_BLOCKS: PromptBlock[] = [
  { id: 'model_spell', label: 'Model spell', enabled: true },
  { id: 'system', label: 'Global system prompt', enabled: true },
  { id: 'persona', label: 'Persona', enabled: true },
  { id: 'character', label: 'Character card', enabled: true },
  { id: 'lorebook', label: 'Matched lorebook', enabled: true },
  { id: 'history', label: 'Chat history', enabled: true },
  { id: 'post_history', label: 'Post-history', enabled: true },
];

export const ImportStatsSchema = z.object({
  characters: z.number(),
  chats: z.number(),
  messages: z.number(),
  swipes: z.number(),
  mediaAssets: z.number(),
  lorebooks: z.number(),
  loreEntries: z.number(),
  personas: z.number(),
  profiles: z.number(),
  presets: z.number(),
  warnings: z.array(z.string()),
});
export type ImportStats = z.infer<typeof ImportStatsSchema>;
