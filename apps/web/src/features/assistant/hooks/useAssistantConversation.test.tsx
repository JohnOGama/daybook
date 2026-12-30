import type { Content } from '@google/genai';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent, ChatInput } from '../src/assistant-api';
import type { LiveVoiceOptions } from '../src/live-voice';
import { useAssistantConversation } from './useAssistantConversation';

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  runLookup: vi.fn(),
  assistantSpaces: vi.fn(async () => [{ id: 's1', name: 'Today', tool: 'list', shared: false, locked: false }]),
  fetchAssistantSettings: vi.fn(async () => ({ offTools: [] })),
  fetchLiveToken: vi.fn(async () => ({ token: 'auth_tokens/one', model: 'live-model' })),
  startLiveVoice: vi.fn(),
}));
vi.mock('../src/assistant-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  streamChat: mocks.streamChat,
  fetchAssistantSettings: mocks.fetchAssistantSettings,
  fetchLiveToken: mocks.fetchLiveToken,
}));
vi.mock('../src/assistant-lookups', () => ({ runLookup: mocks.runLookup, assistantSpaces: mocks.assistantSpaces }));
vi.mock('../src/live-voice', () => ({ startLiveVoice: mocks.startLiveVoice }));

type Reply = ChatEvent[] | ((signal: AbortSignal) => AsyncGenerator<ChatEvent>);
const requests: ChatInput[] = [];

// Each call to streamChat plays the next reply.
function replies(...queue: Reply[]) {
  mocks.streamChat.mockImplementation((input: ChatInput, signal: AbortSignal) => {
    requests.push(structuredClone(input));
    const reply = queue.shift() ?? [{ type: 'text', text: 'ok' }, { type: 'done', parts: [{ text: 'ok' }] }];
    return typeof reply === 'function'
      ? reply(signal)
      : (async function* () {
          yield* reply;
        })();
  });
}

function renderConversation() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useAssistantConversation(), { wrapper });
}

const lastParts = (history: Content[]) => history.at(-1)?.parts ?? [];

beforeEach(() => {
  requests.length = 0;
  mocks.streamChat.mockReset();
  mocks.runLookup.mockReset();
});

describe('useAssistantConversation (chat)', () => {
  it('streams the reply into one message, thinking until the first word', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    replies(async function* () {
      await gate;
      yield { type: 'text', text: 'Three ' };
      yield { type: 'text', text: 'things.' };
      yield { type: 'done', parts: [] };
    });
    const { result } = renderConversation();
    act(() => result.current.send("What's on today?"));
    expect(result.current.state).toBe('thinking');
    expect(result.current.messages).toMatchObject([
      { role: 'user', text: "What's on today?", via: 'chat' },
      { role: 'assistant', text: '', streaming: true },
    ]);
    await act(async () => release());
    await waitFor(() => expect(result.current.state).toBe('idle'));
    expect(result.current.messages).toMatchObject([
      { role: 'user', text: "What's on today?" },
      { role: 'assistant', text: 'Three things.', streaming: false, via: 'chat' },
    ]);
    expect(requests[0]).toMatchObject({ today: expect.any(String), timeZone: expect.any(String), history: [{ role: 'user', parts: [{ text: "What's on today?" }] }] });
  });

  it('sends the readable spaces with the question, so the model can skip listing them', async () => {
    replies();
    const { result } = renderConversation();
    act(() => result.current.send('Hi'));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].spaces).toEqual([{ id: 's1', name: 'Today', tool: 'list', shared: false, locked: false }]);
  });

  it('still asks when the space list can’t be read', async () => {
    replies();
    mocks.assistantSpaces.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderConversation();
    act(() => result.current.send('Hi'));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].spaces).toBeUndefined();
  });

  it('runs the lookups the model asks for and asks again with their results, replaying the model’s turn as sent', async () => {
    const call = { id: 'c1', name: 'get_tasks', args: { from: '2026-12-22', to: '2026-12-22' } };
    replies([{ type: 'calls', calls: [call], parts: [{ functionCall: call, thoughtSignature: 'sig-1' }] }], [{ type: 'text', text: 'Two tasks.' }, { type: 'done', parts: [{ text: 'Two tasks.' }] }]);
    mocks.runLookup.mockResolvedValue({ days: [] });
    const { result } = renderConversation();
    act(() => result.current.send("What's on today?"));
    await waitFor(() => expect(result.current.messages.at(-1)).toMatchObject({ text: 'Two tasks.', streaming: false }));
    expect(mocks.runLookup).toHaveBeenCalledWith('get_tasks', { from: '2026-12-22', to: '2026-12-22' }, expect.objectContaining({ offTools: [] }));
    expect(requests).toHaveLength(2);
    expect(requests[1].history.at(-2)).toEqual({ role: 'model', parts: [{ functionCall: call, thoughtSignature: 'sig-1' }] });
    expect(lastParts(requests[1].history)).toEqual([{ functionResponse: { id: 'c1', name: 'get_tasks', response: { days: [] } } }]);
  });

  it('stops after 5 lookup rounds', async () => {
    const calls: ChatEvent[] = [{ type: 'calls', calls: [{ id: 'c', name: 'list_spaces', args: {} }], parts: [{ functionCall: { id: 'c', name: 'list_spaces', args: {} }, thoughtSignature: 's' }] }];
    replies(calls, calls, calls, calls, calls);
    mocks.runLookup.mockResolvedValue({ spaces: [] });
    const { result } = renderConversation();
    act(() => result.current.send('Dig deep'));
    await waitFor(() => expect(result.current.state).toBe('idle'));
    expect(requests).toHaveLength(5);
    expect(result.current.messages.at(-1)?.text).toBe("Sorry, I couldn't finish looking that up.");
    // The next question doesn't carry a lookup the model never got an answer to.
    act(() => result.current.send('Never mind'));
    await waitFor(() => expect(requests).toHaveLength(6));
    const parts = requests[5].history.flatMap((turn) => turn.parts ?? []);
    expect(parts.filter((part) => part.functionCall)).toHaveLength(parts.filter((part) => part.functionResponse).length);
  });

  it('stop() cancels the stream and keeps the words so far', async () => {
    replies(async function* (signal) {
      yield { type: 'text', text: 'Partly' };
      await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    });
    const { result } = renderConversation();
    act(() => result.current.send('Tell me a story'));
    await waitFor(() => expect(result.current.messages.at(-1)?.text).toBe('Partly'));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.state).toBe('idle'));
    expect(result.current.messages.at(-1)).toMatchObject({ text: 'Partly', streaming: false });
    expect(result.current.error).toBeNull();
  });

  it('shows the server’s refusal and ends the reply', async () => {
    mocks.streamChat.mockImplementation(() =>
      (async function* () {
        throw new Error('AI features are off. Set GEMINI_API_KEY on the server to turn them on.');
      })(),
    );
    const { result } = renderConversation();
    act(() => result.current.send('Hi'));
    await waitFor(() => expect(result.current.error).toBe('AI features are off. Set GEMINI_API_KEY on the server to turn them on.'));
    expect(result.current.state).toBe('idle');
    expect(result.current.messages).toHaveLength(1);
  });

  it('sends at most the last 40 turns, starting with a question', async () => {
    replies();
    const { result } = renderConversation();
    for (let index = 0; index < 23; index += 1) {
      act(() => result.current.send(`Question ${index}`));
      await waitFor(() => expect(result.current.state).toBe('idle'));
    }
    const last = requests.at(-1) as ChatInput;
    expect(last.history.length).toBeLessThanOrEqual(40);
    expect(last.history[0]).toMatchObject({ role: 'user' });
    expect(lastParts(last.history)).toEqual([{ text: 'Question 22' }]);
  });

  it('clear() starts again', async () => {
    replies();
    const { result } = renderConversation();
    act(() => result.current.send('Hi'));
    await waitFor(() => expect(result.current.state).toBe('idle'));
    act(() => result.current.clear());
    expect(result.current.messages).toEqual([]);
    act(() => result.current.send('Again'));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].history).toEqual([{ role: 'user', parts: [{ text: 'Again' }] }]);
  });
});

describe('useAssistantConversation (voice)', () => {
  let voice: { sendText: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
  let live: LiveVoiceOptions;

  beforeEach(() => {
    voice = { sendText: vi.fn(), stop: vi.fn(() => live.onClosed('stopped')) };
    mocks.startLiveVoice.mockReset();
    mocks.startLiveVoice.mockImplementation(async (options: LiveVoiceOptions) => {
      live = options;
      return voice;
    });
  });

  async function startTalking() {
    const rendered = renderConversation();
    await act(() => rendered.result.current.startVoice());
    return rendered;
  }

  it('starts listening with the chat so far as context', async () => {
    replies([{ type: 'text', text: 'Hello.' }, { type: 'done', parts: [] }]);
    const { result } = renderConversation();
    act(() => result.current.send('Hi'));
    await waitFor(() => expect(result.current.state).toBe('idle'));
    await act(() => result.current.startVoice());
    expect(result.current.mode).toBe('voice');
    expect(result.current.state).toBe('listening');
    expect(live.context).toEqual([
      { role: 'user', parts: [{ text: 'Hi' }] },
      { role: 'model', parts: [{ text: 'Hello.' }] },
    ]);
    expect(live.token).toBe('auth_tokens/one');
    expect(mocks.fetchLiveToken).toHaveBeenCalledWith(expect.objectContaining({ spaces: [{ id: 's1', name: 'Today', tool: 'list', shared: false, locked: false }] }));
  });

  it('transcripts become messages marked via voice, and states follow listening and speaking', async () => {
    const { result } = await startTalking();
    act(() => live.onInput("What's "));
    act(() => live.onInput('on today?'));
    expect(result.current.state).toBe('listening');
    act(() => live.onOutput('Three '));
    expect(result.current.state).toBe('speaking');
    act(() => live.onOutput('things.'));
    act(() => live.onTurnComplete());
    expect(result.current.state).toBe('listening');
    expect(result.current.messages).toMatchObject([
      { role: 'user', text: "What's on today?", via: 'voice', streaming: false },
      { role: 'assistant', text: 'Three things.', via: 'voice', streaming: false },
    ]);
  });

  it('answers the model’s lookups through the same runner', async () => {
    mocks.runLookup.mockResolvedValue({ days: [] });
    await startTalking();
    const responses = await live.onLookup([{ id: 'c1', name: 'get_tasks', args: { from: '2026-12-22', to: '2026-12-22' } }]);
    expect(responses).toEqual([{ id: 'c1', name: 'get_tasks', response: { days: [] } }]);
  });

  it('a refused microphone says so and stays in chat', async () => {
    mocks.startLiveVoice.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    const { result } = await startTalking();
    expect(result.current.error).toBe("Daybook can't use your microphone. Allow it in the browser to talk.");
    expect(result.current.mode).toBe('chat');
    expect(result.current.state).toBe('idle');
  });

  it('typed text goes into the live session', async () => {
    const { result } = await startTalking();
    act(() => result.current.send('hi'));
    expect(voice.sendText).toHaveBeenCalledWith('hi');
    expect(mocks.streamChat).not.toHaveBeenCalled();
    expect(result.current.messages).toMatchObject([{ role: 'user', text: 'hi', via: 'voice' }]);
  });

  it('stopVoice returns to chat, and chat carries on from the voice turns', async () => {
    replies();
    const { result } = await startTalking();
    act(() => live.onInput('Remember 42'));
    act(() => live.onOutput('Got it.'));
    act(() => live.onTurnComplete());
    act(() => result.current.stopVoice());
    expect(voice.stop).toHaveBeenCalled();
    expect(result.current.mode).toBe('chat');
    act(() => result.current.send('What number?'));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].history).toEqual([
      { role: 'user', parts: [{ text: 'Remember 42' }] },
      { role: 'model', parts: [{ text: 'Got it.' }] },
      { role: 'user', parts: [{ text: 'What number?' }] },
    ]);
  });

  it('a dropped connection says so and returns to chat', async () => {
    const { result } = await startTalking();
    act(() => live.onClosed('error'));
    expect(result.current.mode).toBe('chat');
    expect(result.current.error).toBe('The voice conversation was cut off. Tap the mic to start again.');
  });

  it('leaving the page stops everything', async () => {
    const { unmount } = await startTalking();
    unmount();
    expect(voice.stop).toHaveBeenCalled();
  });

  it('follows the loudness of whoever is talking', async () => {
    const { result } = await startTalking();
    act(() => {
      live.onLevel(0.5, 'me');
      live.onLevel(0, 'assistant');
    });
    expect(result.current.level).toBeCloseTo(0.3);
    act(() => {
      live.onLevel(0.1, 'me');
      live.onLevel(0.8, 'assistant');
    });
    expect(result.current.level).toBeCloseTo(0.8);
  });
});
