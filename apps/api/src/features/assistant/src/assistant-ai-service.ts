import { randomUUID } from 'node:crypto';
import { GoogleGenAI, Modality } from '@google/genai';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { declarationsFor, systemPrompt } from './assistant-prompt.ts';
import type { AssistantTool, ChatContent } from './assistant-schemas.ts';

export const CHAT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
export const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
export const LIVE_VOICE = process.env.GEMINI_LIVE_VOICE || 'Kore';
const TOKEN_LIFETIME_MS = 30 * 60_000;
const NEW_SESSION_WINDOW_MS = 60_000;

export type LookupCall = { id: string; name: string; args: Record<string, unknown> };
export type ChatEvent = { type: 'text'; text: string } | { type: 'calls'; calls: LookupCall[] } | { type: 'done' } | { type: 'error'; message: string };
type ChatInput = { today: string; timeZone: string; history: ChatContent[]; offTools: AssistantTool[] };

// Unlike the other AI features this sends Google what the browser's lookups returned, on demand, never Vaults.
// ponytail: no per-user rate limit on these calls; add one before opening sign-ups to strangers
@Injectable()
export class AssistantAiService {
  private readonly client = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

  get enabled(): boolean {
    return this.client !== null;
  }

  async *chat({ today, timeZone, history, offTools }: ChatInput): AsyncGenerator<ChatEvent> {
    const client = this.requireClient();
    const stream = await client.models.generateContentStream({
      model: CHAT_MODEL,
      contents: history,
      config: { systemInstruction: systemPrompt({ today, timeZone }), tools: [{ functionDeclarations: declarationsFor(offTools) }] },
    });
    const calls: LookupCall[] = [];
    for await (const chunk of stream) {
      if (chunk.text) yield { type: 'text', text: chunk.text };
      for (const call of chunk.functionCalls ?? []) {
        if (call.name) calls.push({ id: call.id || randomUUID(), name: call.name, args: call.args ?? {} });
      }
    }
    yield calls.length > 0 ? { type: 'calls', calls } : { type: 'done' };
  }

  // A one-use token the browser connects to Gemini Live with, so audio never passes through this server. Everything
  // the session runs with is fixed here (lockAdditionalFields: [] locks every field), so the browser can't change the
  // persona or offer lookups that are switched off.
  async liveToken({ today, timeZone, offTools }: Omit<ChatInput, 'history'>): Promise<{ token: string; model: string }> {
    const client = this.requireClient();
    const now = Date.now();
    const token = await client.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + TOKEN_LIFETIME_MS).toISOString(),
        newSessionExpireTime: new Date(now + NEW_SESSION_WINDOW_MS).toISOString(),
        liveConnectConstraints: {
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: systemPrompt({ today, timeZone }),
            tools: [{ functionDeclarations: declarationsFor(offTools) }],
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
    });
    if (!token.name) throw new Error('Gemini returned no token');
    return { token: token.name, model: LIVE_MODEL };
  }

  private requireClient(): GoogleGenAI {
    if (!this.client) throw new ServiceUnavailableException('AI features are off. Set GEMINI_API_KEY on the server to turn them on.');
    return this.client;
  }
}
