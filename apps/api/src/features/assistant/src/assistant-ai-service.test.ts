import { ApiError } from '@google/genai';
import { BadGatewayException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AssistantAiService, type ChatEvent, LIVE_MODEL } from './assistant-ai-service.ts';

const input = { today: '2026-12-22', timeZone: 'UTC', history: [{ role: 'user' as const, parts: [{ text: "What's on today?" }] }], offTools: [] };

async function collect(events: AsyncGenerator<ChatEvent>) {
  const all: ChatEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

// Stands in for Gemini: streams the given chunks.
function withChunks(chunks: object[]) {
  const service = new AssistantAiService();
  const generateContentStream = vi.fn(async (_request: unknown) =>
    (async function* () {
      yield* chunks;
    })(),
  );
  Object.assign(service, { client: { models: { generateContentStream } } });
  return { service, generateContentStream };
}

describe('AssistantAiService.chat', () => {
  it('streams text deltas, then done', async () => {
    const { service } = withChunks([{ text: 'Three ' }, { text: '' }, { text: 'things.' }]);
    expect(await collect(service.chat(input))).toEqual([{ type: 'text', text: 'Three ' }, { type: 'text', text: 'things.' }, { type: 'done', parts: [] }]);
  });

  it('ends with the lookups the model asked for, giving each an id', async () => {
    const call = { name: 'get_tasks', args: { from: '2026-12-22', to: '2026-12-22' } };
    const { service } = withChunks([{ functionCalls: [call], candidates: [{ content: { role: 'model', parts: [{ functionCall: call }] } }] }]);
    expect((await collect(service.chat(input))).at(-1)).toMatchObject({
      type: 'calls',
      calls: [{ id: expect.any(String), name: 'get_tasks', args: { from: '2026-12-22', to: '2026-12-22' } }],
    });
  });

  it('puts the spaces in the prompt, leaving out switched-off tools', async () => {
    const { service, generateContentStream } = withChunks([{ text: 'Hi' }]);
    const spaces = [
      { id: 's1', name: 'Today', tool: 'list' as const, shared: false, locked: false },
      { id: 's2', name: 'Savings jar', tool: 'budget' as const, shared: false, locked: false },
    ];
    await collect(service.chat({ ...input, spaces, offTools: ['budget'] }));
    const [request] = generateContentStream.mock.calls[0] as [{ config: { systemInstruction: string } }];
    expect(request.config.systemInstruction).toContain('Today');
    expect(request.config.systemInstruction).not.toContain('Savings jar');
  });

  it('sends the persona and only the switched-on lookups', async () => {
    const { service, generateContentStream } = withChunks([{ text: 'Hi' }]);
    await collect(service.chat({ ...input, offTools: ['budget'] }));
    const [request] = generateContentStream.mock.calls[0] as [{ contents: unknown; config: { systemInstruction: string; tools: { functionDeclarations: { name: string }[] }[] } }];
    expect(request.contents).toEqual(input.history);
    expect(request.config.systemInstruction).toContain('2026-12-22');
    expect(request.config.tools[0].functionDeclarations.map(({ name }) => name)).not.toContain('get_budget');
  });

  it('is off without a key', async () => {
    const service = new AssistantAiService();
    Object.assign(service, { client: null });
    await expect(collect(service.chat(input))).rejects.toThrow(ServiceUnavailableException);
  });
});

describe('AssistantAiService.chat turns', () => {
  const candidate = (parts: object[]) => ({ candidates: [{ content: { role: 'model', parts } }] });

  it('hands back the model’s turn with its thought signatures, so the next request can replay it', async () => {
    const { service } = withChunks([
      { text: 'Let me look. ', ...candidate([{ text: 'Let me look. ' }]) },
      { functionCalls: [{ name: 'list_spaces', args: {} }], ...candidate([{ functionCall: { name: 'list_spaces', args: {} }, thoughtSignature: 'sig-1' }]) },
    ]);
    const last = (await collect(service.chat(input))).at(-1);
    expect(last).toEqual({
      type: 'calls',
      calls: [{ id: expect.any(String), name: 'list_spaces', args: {} }],
      parts: [{ text: 'Let me look. ' }, { functionCall: { id: expect.any(String), name: 'list_spaces', args: {} }, thoughtSignature: 'sig-1' }],
    });
    if (last?.type !== 'calls') throw new Error('expected calls');
    expect((last.parts[1] as { functionCall: { id: string } }).functionCall.id).toBe(last.calls[0].id);
  });

  it('joins streamed text into one part unless a signature sits on it', async () => {
    const { service } = withChunks([
      { text: 'Hel', ...candidate([{ text: 'Hel' }]) },
      { text: 'lo.', ...candidate([{ text: 'lo.' }]) },
      { text: '', ...candidate([{ text: '', thoughtSignature: 'sig-2' }]) },
    ]);
    expect((await collect(service.chat(input))).at(-1)).toEqual({ type: 'done', parts: [{ text: 'Hello.' }, { text: '', thoughtSignature: 'sig-2' }] });
  });

  it('turns a Gemini refusal into a 502, and a rate limit into a 429, not a 500', async () => {
    const service = new AssistantAiService();
    const failWith = (status: number) =>
      Object.assign(service, { client: { models: { generateContentStream: vi.fn(async () => { throw new ApiError({ message: 'nope', status }); }) } } });
    failWith(400);
    await expect(collect(service.chat(input))).rejects.toThrow(BadGatewayException);
    failWith(429);
    await expect(collect(service.chat(input))).rejects.toSatisfy((error) => error instanceof HttpException && error.getStatus() === 429);
  });
});

describe('AssistantAiService.liveToken', () => {
  it('makes a one-use token locked to the persona, the switched-on lookups and transcripts', async () => {
    const service = new AssistantAiService();
    const create = vi.fn(async (_request: unknown) => ({ name: 'auth_tokens/abc' }));
    Object.assign(service, { client: { authTokens: { create } } });
    expect(await service.liveToken({ today: '2026-12-22', timeZone: 'UTC', offTools: ['budget'] })).toEqual({ token: 'auth_tokens/abc', model: LIVE_MODEL });
    const { config } = create.mock.calls[0][0] as { config: any };
    expect(config.uses).toBe(1);
    expect(Date.parse(config.expireTime) - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(Date.parse(config.newSessionExpireTime) - Date.now()).toBeLessThanOrEqual(60_000);
    const live = config.liveConnectConstraints;
    expect(live.model).toBe(LIVE_MODEL);
    expect(live.config.systemInstruction).toContain('2026-12-22');
    expect(live.config.inputAudioTranscription).toEqual({});
    expect(live.config.outputAudioTranscription).toEqual({});
    expect(live.config.tools[0].functionDeclarations.map(({ name }: { name: string }) => name)).not.toContain('get_budget');
    expect(config.lockAdditionalFields).toEqual([]);
  });

  it('is off without a key', async () => {
    const service = new AssistantAiService();
    Object.assign(service, { client: null });
    await expect(service.liveToken({ today: '2026-12-22', timeZone: 'UTC', offTools: [] })).rejects.toThrow(ServiceUnavailableException);
  });
});
