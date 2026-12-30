import { z } from 'zod';

// The space tools the assistant can read. Vault is never one of them: its contents are encrypted in the browser.
export const ASSISTANT_TOOLS = ['list', 'notebook', 'book', 'budget', 'fitness', 'jobs', 'diagram', 'pipelines', 'skills', 'uptime', 'focus', 'security'] as const;
export type AssistantTool = (typeof ASSISTANT_TOOLS)[number];

export const settingsSchema = z.object({ offTools: z.array(z.enum(ASSISTANT_TOOLS)).max(ASSISTANT_TOOLS.length) });

// Room for the thought signatures Gemini attaches to its turns (a few KB each), well under the 2 MB body limit.
const MAX_HISTORY_CHARS = 262_144;
const thoughtSignature = z.string().max(65_536).optional();
const args = z.record(z.string(), z.unknown());

// One turn of the conversation as Gemini's `Content`: text, a lookup the model asked for, or the lookup's result.
// Model turns come back exactly as Gemini sent them, with their `thoughtSignature`: Gemini 3 refuses a request whose
// replayed function calls lost it.
const partSchema = z.union([
  z.object({ text: z.string(), thoughtSignature }).strict(),
  z.object({ functionCall: z.object({ id: z.string().max(100).optional(), name: z.string().max(100), args: args.optional() }), thoughtSignature }).strict(),
  z.object({ functionResponse: z.object({ id: z.string().max(100).optional(), name: z.string().max(100), response: args }) }).strict(),
]);
export const contentSchema = z.object({ role: z.enum(['user', 'model']), parts: z.array(partSchema).min(1).max(20) });
export type ChatContent = z.infer<typeof contentSchema>;

// The person's spaces as the browser's list_spaces sees them, sent with each request so the model can skip that
// round. Never a Vault.
const spaceSchema = z.object({ id: z.string().min(1).max(100), name: z.string().max(200), tool: z.enum(ASSISTANT_TOOLS), shared: z.boolean(), locked: z.boolean() });
export type AssistantSpace = z.infer<typeof spaceSchema>;

export const chatSchema = z.object({
  today: z.iso.date(),
  timeZone: z.string().min(1).max(64),
  spaces: z.array(spaceSchema).max(300).default([]),
  history: z
    .array(contentSchema)
    .min(1)
    .max(40)
    .refine((history) => JSON.stringify(history).length <= MAX_HISTORY_CHARS, 'The conversation is too long'),
});
export const liveTokenSchema = chatSchema.pick({ today: true, timeZone: true, spaces: true });
