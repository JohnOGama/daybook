import { randomUUID } from 'node:crypto';
import { ApiError, GoogleGenAI, Modality, type Part } from '@google/genai';
import { BadGatewayException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { declarationsFor, systemPrompt } from './assistant-prompt.ts';
import type { AssistantSpace, AssistantTool, ChatContent } from './assistant-schemas.ts';

export const CHAT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
export const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
export const LIVE_VOICE = process.env.GEMINI_LIVE_VOICE || 'Kore';
const TOKEN_LIFETIME_MS = 30 * 60_000;
const NEW_SESSION_WINDOW_MS = 60_000;

export type LookupCall = { id: string; name: string; args: Record<string, unknown> };
// `parts` is the model's whole turn as Gemini sent it (thought signatures included), for the browser to put in the
// history as is.
export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'calls'; calls: LookupCall[]; parts: Part[] }
  | { type: 'done'; parts: Part[] }
  | { type: 'error'; message: string };
type ChatInput = { today: string; timeZone: string; history: ChatContent[]; offTools: AssistantTool[]; spaces?: AssistantSpace[] };

// The prompt for this person now: switched-off tools' spaces are left out even if the browser sent them.
const promptFor = ({ today, timeZone, offTools, spaces }: Omit<ChatInput, 'history'>) =>
  systemPrompt({ today, timeZone, spaces: spaces?.filter(({ tool }) => !offTools.includes(tool)) });

// Unlike the other AI features this sends Google what the browser's lookups returned, on demand, never Vaults.
// ponytail: no per-user rate limit on these calls; add one before opening sign-ups to strangers
@Injectable()
export class AssistantAiService {
  private readonly client = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

  get enabled(): boolean {
    return this.client !== null;
  }

  async *chat({ history, ...input }: ChatInput): AsyncGenerator<ChatEvent> {
    const client = this.requireClient();
    const stream = await gemini(() =>
      client.models.generateContentStream({
        model: CHAT_MODEL,
        contents: history,
        config: { systemInstruction: promptFor(input), tools: [{ functionDeclarations: declarationsFor(input.offTools) }] },
      }),
    );
    const parts: Part[] = [];
    const calls: LookupCall[] = [];
    for await (const chunk of stream) {
      if (chunk.text) yield { type: 'text', text: chunk.text };
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        if (part.functionCall?.name) {
          const call = { id: part.functionCall.id || randomUUID(), name: part.functionCall.name, args: part.functionCall.args ?? {} };
          calls.push(call);
          parts.push({ ...part, functionCall: call });
        } else if (part.text !== undefined && !part.thought) addText(parts, part);
      }
    }
    yield calls.length > 0 ? { type: 'calls', calls, parts } : { type: 'done', parts };
  }

  // A one-use token the browser connects to Gemini Live with, so audio never passes through this server. Everything
  // the session runs with is fixed here (lockAdditionalFields: [] locks every field), so the browser can't change the
  // persona or offer lookups that are switched off.
  async liveToken(input: Omit<ChatInput, 'history'>): Promise<{ token: string; model: string }> {
    const client = this.requireClient();
    const now = Date.now();
    const token = await gemini(() => client.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + TOKEN_LIFETIME_MS).toISOString(),
        newSessionExpireTime: new Date(now + NEW_SESSION_WINDOW_MS).toISOString(),
        liveConnectConstraints: {
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: promptFor(input),
            tools: [{ functionDeclarations: declarationsFor(input.offTools) }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: LIVE_VOICE } } },
            contextWindowCompression: { slidingWindow: {} },
            sessionResumption: {},
          },
        },
        lockAdditionalFields: [],
        httpOptions: { apiVersion: 'v1alpha' },
      },
    }));
    if (!token.name) throw new Error('Gemini returned no token');
    return { token: token.name, model: LIVE_MODEL };
  }

  private requireClient(): GoogleGenAI {
    if (!this.client) throw new ServiceUnavailableException('AI features are off. Set GEMINI_API_KEY on the server to turn them on.');
    return this.client;
  }
}

// Streamed text arrives in many small parts; plain ones are joined so the history stays small. A part carrying a
// thought signature is kept whole, as Gemini asks.
function addText(parts: Part[], part: Part) {
  const previous = parts.at(-1);
  if (previous && previous.text !== undefined && !previous.thoughtSignature && !part.thoughtSignature) previous.text += part.text;
  else parts.push({ text: part.text, ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}) });
}

// Gemini's own refusals become a 502 (or a 429 when it is busy), never an unexplained 500.
async function gemini<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    console.error('Gemini refused the assistant request', error.status, error.message);
    if (error.status === HttpStatus.TOO_MANY_REQUESTS) throw new HttpException('The AI service is busy. Please try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    throw new BadGatewayException("The assistant couldn't answer just now.");
  }
}
