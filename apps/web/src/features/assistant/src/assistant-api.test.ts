import { afterEach, expect, it, vi } from 'vitest';
import { type ChatEvent, streamChat } from './assistant-api';

const input = { today: '2026-12-22', timeZone: 'UTC', history: [{ role: 'user', parts: [{ text: 'Hi' }] }] };

function streamOf(chunks: string[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(events: AsyncGenerator<ChatEvent>) {
  const all: ChatEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

afterEach(() => vi.unstubAllGlobals());

it('streamChat joins lines split across chunks', async () => {
  const fetchMock = vi.fn(async () => new Response(streamOf(['{"type":"text","te', 'xt":"Hi"}\n{"type":"do', 'ne","parts":[]}\n'])));
  vi.stubGlobal('fetch', fetchMock);
  expect(await collect(streamChat(input, new AbortController().signal))).toEqual([{ type: 'text', text: 'Hi' }, { type: 'done', parts: [] }]);
  expect(fetchMock).toHaveBeenCalledWith('/api/assistant/chat', expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }));
});

it('streamChat throws the server’s message on a refused request', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: 'AI features are off. Set GEMINI_API_KEY on the server to turn them on.' }, { status: 503 })));
  await expect(collect(streamChat(input, new AbortController().signal))).rejects.toThrow('AI features are off. Set GEMINI_API_KEY on the server to turn them on.');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
  await expect(collect(streamChat(input, new AbortController().signal))).rejects.toThrow("The assistant couldn't answer just now.");
});
