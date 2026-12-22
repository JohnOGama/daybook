import { type Content, type FunctionCall, type FunctionResponse, GoogleGenAI, type LiveServerMessage, type Session } from '@google/genai';

// A voice conversation with Gemini Live, straight from the browser with a one-use token from the API, so audio
// never passes through Daybook's server. The mic goes up as 16 kHz PCM; the reply comes back as 24 kHz PCM.

export type LiveToken = { token: string; model: string };
export type LiveVoice = { sendText(text: string): void; stop(): void };
export type LiveVoiceOptions = LiveToken & {
  // The chat so far, sent once at the start so the voice carries on the conversation.
  context: Content[];
  onInput(text: string): void;
  onOutput(text: string): void;
  onTurnComplete(): void;
  onLookup(calls: FunctionCall[]): Promise<FunctionResponse[]>;
  onLevel(level: number, who: 'me' | 'assistant'): void;
  onClosed(reason: 'stopped' | 'error'): void;
  reconnect(): Promise<LiveToken>;
};

const OUTPUT_RATE = 24_000;

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function pcmSamples(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
  return Float32Array.from(pcm, (sample) => sample / 0x8000);
}

function loudness(analyser: AnalyserNode, samples: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / samples.length) * 3);
}

export async function startLiveVoice(options: LiveVoiceOptions): Promise<LiveVoice> {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const micContext = new AudioContext();
  const speakerContext = new AudioContext({ sampleRate: OUTPUT_RATE });
  // These are made after awaits, past the tap on the mic, so some browsers start them suspended.
  void micContext.resume();
  void speakerContext.resume();
  const micAnalyser = micContext.createAnalyser();
  const speakerAnalyser = speakerContext.createAnalyser();
  const levels = new Float32Array(512);
  micAnalyser.fftSize = levels.length;
  speakerAnalyser.fftSize = levels.length;
  speakerAnalyser.connect(speakerContext.destination);

  let recorder: AudioWorkletNode | null = null;
  let session: Session | null = null;
  let generation = 0;
  let handle: string | null = null;
  let connecting = false;
  // A resumed session that closes before saying anything isn't resumed again, so a broken handle can't loop.
  let unproven = false;
  let ended = false;
  let frame = 0;
  let playAt = 0;
  const playing = new Set<AudioBufferSourceNode>();
  const cancelled = new Set<string>();

  function end(reason: 'stopped' | 'error') {
    if (ended) return;
    ended = true;
    generation += 1;
    cancelAnimationFrame(frame);
    session?.close();
    for (const track of mic.getTracks()) track.stop();
    recorder?.disconnect();
    void micContext.close();
    void speakerContext.close();
    options.onClosed(reason);
  }

  function clearSpeech() {
    for (const source of playing) source.stop();
    playing.clear();
    playAt = 0;
  }

  function play(base64: string) {
    const samples = pcmSamples(base64);
    if (samples.length === 0) return;
    const buffer = speakerContext.createBuffer(1, samples.length, OUTPUT_RATE);
    buffer.getChannelData(0).set(samples);
    const source = speakerContext.createBufferSource();
    source.buffer = buffer;
    source.connect(speakerAnalyser);
    playAt = Math.max(playAt, speakerContext.currentTime);
    source.start(playAt);
    playAt += buffer.duration;
    playing.add(source);
    source.onended = () => playing.delete(source);
  }

  async function answer(calls: FunctionCall[], to: Session) {
    const responses = await options.onLookup(calls);
    const kept = responses.filter(({ id }) => !id || !cancelled.has(id));
    if (!ended && kept.length > 0) to.sendToolResponse({ functionResponses: kept });
  }

  function onMessage(message: LiveServerMessage, own: Session | null) {
    unproven = false;
    const update = message.sessionResumptionUpdate;
    if (update?.resumable && update.newHandle) handle = update.newHandle;
    if (message.goAway) void resume();
    const content = message.serverContent;
    if (content?.interrupted) clearSpeech();
    if (content?.inputTranscription?.text) options.onInput(content.inputTranscription.text);
    if (content?.outputTranscription?.text) options.onOutput(content.outputTranscription.text);
    for (const part of content?.modelTurn?.parts ?? []) if (part.inlineData?.data) play(part.inlineData.data);
    if (content?.turnComplete) options.onTurnComplete();
    for (const id of message.toolCallCancellation?.ids ?? []) cancelled.add(id);
    const calls = message.toolCall?.functionCalls;
    if (calls?.length && own) void answer(calls, own);
  }

  async function connect({ token, model }: LiveToken, resumeWith: string | null): Promise<Session> {
    const mine = ++generation;
    let opened: Session | null = null;
    const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: 'v1alpha' } });
    opened = await ai.live.connect({
      model,
      config: resumeWith ? { sessionResumption: { handle: resumeWith } } : {},
      callbacks: {
        onmessage: (message) => mine === generation && onMessage(message, opened),
        onclose: () => mine === generation && void resume(),
      },
    });
    return opened;
  }

  // Gemini closes a Live connection every few minutes (a goAway comes first). Carry on in a new one with a fresh
  // token and the resumption handle; without a handle, or if that fails, the conversation ends.
  async function resume() {
    if (ended || connecting) return;
    const previous = session;
    generation += 1;
    if (!handle || unproven) return end('error');
    connecting = true;
    try {
      const next = await connect(await options.reconnect(), handle);
      if (ended) return next.close();
      session = next;
      unproven = true;
      previous?.close();
    } catch {
      end('error');
    } finally {
      connecting = false;
    }
  }

  try {
    await micContext.audioWorklet.addModule('/pcm-recorder-worklet.js');
    session = await connect(options, null);
  } catch (error) {
    end('error');
    throw error;
  }
  if (options.context.length > 0) session.sendClientContent({ turns: options.context, turnComplete: false });

  const micSource = micContext.createMediaStreamSource(mic);
  recorder = new AudioWorkletNode(micContext, 'pcm-recorder');
  recorder.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
    if (!ended) session?.sendRealtimeInput({ audio: { data: toBase64(data), mimeType: 'audio/pcm;rate=16000' } });
  };
  micSource.connect(micAnalyser);
  micSource.connect(recorder);

  const measure = () => {
    options.onLevel(loudness(micAnalyser, levels), 'me');
    options.onLevel(loudness(speakerAnalyser, levels), 'assistant');
    frame = requestAnimationFrame(measure);
  };
  frame = requestAnimationFrame(measure);

  return {
    sendText: (text) => session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true }),
    stop: () => end('stopped'),
  };
}
