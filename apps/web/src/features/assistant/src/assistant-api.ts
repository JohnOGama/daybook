import type { Content } from '@google/genai';

// The tools the assistant can read, the same list as the API's. Vault is never one of them.
export const ASSISTANT_TOOLS = ['list', 'notebook', 'book', 'budget', 'fitness', 'jobs', 'diagram', 'pipelines', 'skills', 'uptime', 'focus', 'security'] as const;
export type AssistantTool = (typeof ASSISTANT_TOOLS)[number];

export const TOOL_LABELS: Record<AssistantTool, string> = {
  list: 'List',
  notebook: 'Notebook',
  book: 'Book',
  budget: 'Budget',
  fitness: 'Fitness',
  jobs: 'Job hunt',
  diagram: 'Database diagram',
  pipelines: 'Pipelines',
  skills: 'Skills',
  uptime: 'Uptime',
  focus: 'Focus',
  security: 'Security',
};

export type AssistantSettings = { offTools: AssistantTool[] };

export async function fetchAssistantSettings(): Promise<AssistantSettings> {
  const response = await fetch('/api/assistant/settings');
  if (!response.ok) throw new Error('Could not load the assistant settings');
  return response.json();
}

export async function saveAssistantSettings(offTools: AssistantTool[]): Promise<void> {
  const response = await fetch('/api/assistant/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offTools }) });
  if (!response.ok) throw new Error('Could not save the assistant settings');
}

export type LookupCall = { id: string; name: string; args: Record<string, unknown> };
// One line of the streamed reply, the same union the API writes.
export type ChatEvent = { type: 'text'; text: string } | { type: 'calls'; calls: LookupCall[] } | { type: 'done' } | { type: 'error'; message: string };
export type ChatInput = { today: string; timeZone: string; history: Content[] };

export const COULD_NOT_ANSWER = "The assistant couldn't answer just now.";

async function refusal(response: Response): Promise<Error> {
  const body = await response.json().catch(() => null);
  return new Error(typeof body?.message === 'string' ? body.message : COULD_NOT_ANSWER);
}

// Reads the NDJSON reply as it arrives; a line can be split across chunks, so the unfinished tail is kept.
export async function* streamChat(input: ChatInput, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const response = await fetch('/api/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal });
  if (!response.ok || !response.body) throw await refusal(response);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as ChatEvent;
    if (done) break;
  }
  if (buffer.trim()) yield JSON.parse(buffer) as ChatEvent;
}

export async function fetchLiveToken(input: { today: string; timeZone: string }): Promise<{ token: string; model: string }> {
  const response = await fetch('/api/assistant/live-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  if (!response.ok) throw await refusal(response);
  return response.json();
}
