import type { LiveServerMessage } from '@google/genai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startLiveVoice } from './live-voice';

type Callbacks = { onmessage(message: LiveServerMessage): void; onclose?(event: CloseEvent): void };
type FakeSession = { sendClientContent: ReturnType<typeof vi.fn>; sendRealtimeInput: ReturnType<typeof vi.fn>; sendToolResponse: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };

const connections = vi.hoisted(() => [] as { params: { model: string; config?: Record<string, unknown>; callbacks: Callbacks }; session: FakeSession; apiKey: string }[]);

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    live: { connect(params: { model: string; callbacks: Callbacks }): Promise<FakeSession> };
    constructor({ apiKey }: { apiKey: string }) {
      this.live = {
        connect: async (params) => {
          const session = { sendClientContent: vi.fn(), sendRealtimeInput: vi.fn(), sendToolResponse: vi.fn(), close: vi.fn() };
          connections.push({ params: params as never, session, apiKey });
          return session;
        },
      };
    }
  },
}));

const tracks = [{ stop: vi.fn() }];
const contexts: FakeAudioContext[] = [];
const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
const workletNodes: FakeWorkletNode[] = [];

const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });

class FakeAudioContext {
  currentTime = 0;
  sampleRate: number;
  destination = node();
  audioWorklet = { addModule: vi.fn(async () => {}) };
  close = vi.fn(async () => {});
  resume = vi.fn(async () => {});
  constructor(options?: { sampleRate?: number }) {
    this.sampleRate = options?.sampleRate ?? 48_000;
    contexts.push(this);
  }
  createMediaStreamSource = () => node();
  createAnalyser = () => ({ ...node(), fftSize: 0, getFloatTimeDomainData: (array: Float32Array) => array.fill(0.5) });
  createGain = () => node();
  createBuffer = (_channels: number, length: number, sampleRate: number) => ({ duration: length / sampleRate, getChannelData: () => new Float32Array(length) });
  createBufferSource = () => {
    const source = { ...node(), buffer: null, onended: null, start: vi.fn(), stop: vi.fn() };
    sources.push(source);
    return source;
  };
}

class FakeWorkletNode {
  port = { onmessage: null as ((event: MessageEvent) => void) | null };
  connect = vi.fn();
  disconnect = vi.fn();
  constructor() {
    workletNodes.push(this);
  }
}

const options = () => ({
  token: 'auth_tokens/one',
  model: 'live-model',
  context: [{ role: 'user', parts: [{ text: 'Earlier question' }] }],
  onInput: vi.fn(),
  onOutput: vi.fn(),
  onTurnComplete: vi.fn(),
  onLookup: vi.fn(async (_calls: unknown): Promise<{ id: string; name: string; response: Record<string, unknown> }[]> => [{ id: 'c1', name: 'get_tasks', response: { days: [] } }]),
  onLevel: vi.fn(),
  onClosed: vi.fn(),
  reconnect: vi.fn(async () => ({ token: 'auth_tokens/two', model: 'live-model' })),
});

const message = (fields: object) => fields as LiveServerMessage;
const last = () => connections.at(-1) as (typeof connections)[number];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  connections.length = 0;
  contexts.length = 0;
  sources.length = 0;
  workletNodes.length = 0;
  tracks[0].stop.mockClear();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => tracks })) } });
});

afterEach(() => vi.unstubAllGlobals());

describe('startLiveVoice', () => {
  it('sends the chat so far as context, streams the mic, then both transcripts', async () => {
    const callbacks = options();
    await startLiveVoice(callbacks);
    expect(last().apiKey).toBe('auth_tokens/one');
    expect(last().params.model).toBe('live-model');
    expect(last().session.sendClientContent).toHaveBeenCalledWith({ turns: callbacks.context, turnComplete: false });
    // Made after an await, so the contexts are resumed in case the browser started them suspended.
    expect(contexts.every(({ resume }) => resume.mock.calls.length === 1)).toBe(true);

    workletNodes[0].port.onmessage?.({ data: new Int16Array([1, 2]).buffer } as MessageEvent);
    expect(last().session.sendRealtimeInput).toHaveBeenCalledWith({ audio: { data: expect.any(String), mimeType: 'audio/pcm;rate=16000' } });

    last().params.callbacks.onmessage(message({ serverContent: { inputTranscription: { text: "What's on" } } }));
    last().params.callbacks.onmessage(message({ serverContent: { outputTranscription: { text: 'Three things' } } }));
    last().params.callbacks.onmessage(message({ serverContent: { turnComplete: true } }));
    expect(callbacks.onInput).toHaveBeenCalledWith("What's on");
    expect(callbacks.onOutput).toHaveBeenCalledWith('Three things');
    expect(callbacks.onTurnComplete).toHaveBeenCalled();
  });

  it('answers lookups with sendToolResponse, leaving out cancelled ones', async () => {
    const callbacks = options();
    callbacks.onLookup.mockResolvedValue([
      { id: 'c1', name: 'get_tasks', response: { days: [] } },
      { id: 'c2', name: 'get_jobs', response: {} },
    ]);
    await startLiveVoice(callbacks);
    last().params.callbacks.onmessage(message({ toolCall: { functionCalls: [{ id: 'c1', name: 'get_tasks', args: {} }, { id: 'c2', name: 'get_jobs', args: {} }] } }));
    last().params.callbacks.onmessage(message({ toolCallCancellation: { ids: ['c2'] } }));
    await flush();
    expect(callbacks.onLookup).toHaveBeenCalledWith([{ id: 'c1', name: 'get_tasks', args: {} }, { id: 'c2', name: 'get_jobs', args: {} }]);
    expect(last().session.sendToolResponse).toHaveBeenCalledWith({ functionResponses: [{ id: 'c1', name: 'get_tasks', response: { days: [] } }] });
  });

  it('plays speech back to back and drops what is queued when interrupted', async () => {
    await startLiveVoice(options());
    const audio = btoa(String.fromCharCode(...new Uint8Array(new Int16Array(2400).buffer)));
    const speech = message({ serverContent: { modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } } });
    last().params.callbacks.onmessage(speech);
    last().params.callbacks.onmessage(speech);
    expect(sources.map(({ start }) => start.mock.calls[0][0])).toEqual([0, 0.1]);
    last().params.callbacks.onmessage(message({ serverContent: { interrupted: true } }));
    expect(sources.every(({ stop }) => stop.mock.calls.length === 1)).toBe(true);
  });

  it('reconnects once with a fresh token and the resumption handle', async () => {
    const callbacks = options();
    await startLiveVoice(callbacks);
    const first = last();
    first.params.callbacks.onmessage(message({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-1' } }));
    first.params.callbacks.onmessage(message({ goAway: { timeLeft: '5s' } }));
    await flush();
    expect(callbacks.reconnect).toHaveBeenCalledTimes(1);
    expect(connections).toHaveLength(2);
    expect(last().apiKey).toBe('auth_tokens/two');
    expect(last().params.config).toEqual({ sessionResumption: { handle: 'handle-1' } });
    expect(first.session.close).toHaveBeenCalled();
    // The old session closing afterwards doesn't start another one.
    first.params.callbacks.onclose?.({} as CloseEvent);
    await flush();
    expect(connections).toHaveLength(2);
    expect(callbacks.onClosed).not.toHaveBeenCalled();
  });

  it('ends with an error when the connection drops and it cannot resume', async () => {
    const callbacks = options();
    await startLiveVoice(callbacks);
    last().params.callbacks.onclose?.({} as CloseEvent);
    await flush();
    expect(callbacks.onClosed).toHaveBeenCalledWith('error');
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('stop() closes the session, every mic track and the audio contexts', async () => {
    const callbacks = options();
    const voice = await startLiveVoice(callbacks);
    voice.stop();
    expect(last().session.close).toHaveBeenCalled();
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(contexts.every(({ close }) => close.mock.calls.length === 1)).toBe(true);
    expect(callbacks.onClosed).toHaveBeenCalledWith('stopped');
    last().params.callbacks.onclose?.({} as CloseEvent);
    expect(callbacks.onClosed).toHaveBeenCalledTimes(1);
  });

  it('sends typed text into the live session', async () => {
    const voice = await startLiveVoice(options());
    voice.sendText('hi');
    expect(last().session.sendClientContent).toHaveBeenLastCalledWith({ turns: [{ role: 'user', parts: [{ text: 'hi' }] }], turnComplete: true });
  });
});
