'use client';

import type { Content, FunctionCall, Part } from '@google/genai';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToday } from '@/shared/hooks/useToday';
import { type AssistantSettings, COULD_NOT_ANSWER, fetchLiveToken, type LookupCall, streamChat } from '../src/assistant-api';
import { assistantSpaces, type LookupContext, runLookup } from '../src/assistant-lookups';
import { type LiveVoice, startLiveVoice } from '../src/live-voice';
import { ASSISTANT_SETTINGS_KEY, useAssistantSettings } from './useAssistantSettings';

export type ConversationMessage = { id: string; role: 'user' | 'assistant'; text: string; streaming: boolean; via: 'chat' | 'voice' };
export type ConversationState = 'idle' | 'thinking' | 'speaking' | 'listening';

const MAX_TURNS = 40;
const MAX_HISTORY_CHARS = 250_000;
const MAX_LOOKUP_ROUNDS = 5;
const GAVE_UP = "Sorry, I couldn't finish looking that up.";
const NO_MIC = "Daybook can't use your microphone. Allow it in the browser to talk.";
const CUT_OFF = 'The voice conversation was cut off. Tap the mic to start again.';
const MIC_ERRORS = new Set(['NotAllowedError', 'NotFoundError', 'NotReadableError', 'SecurityError', 'OverconstrainedError']);
// The mic is quieter than the speaker in the dots, so listening moves them less than talking.
const MIC_SCALE = 0.6;

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const isQuestion = (turn: Content) => turn.role === 'user' && Boolean(turn.parts?.some((part) => part.text !== undefined));

// The newest turns that fit the API's limits, starting at a question so no lookup answer is cut from its call.
export function recentHistory(history: Content[]): Content[] {
  let recent = history.slice(-MAX_TURNS);
  const fits = () => JSON.stringify(recent).length <= MAX_HISTORY_CHARS;
  while (recent.length > 1 && (!isQuestion(recent[0]) || !fits())) recent = recent.slice(1);
  return recent;
}

export function useAssistantConversation() {
  const queryClient = useQueryClient();
  const today = useToday();
  const { offTools } = useAssistantSettings();
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [state, setState] = useState<ConversationState>('idle');
  const [mode, setMode] = useState<'chat' | 'voice'>('chat');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const history = useRef<Content[]>([]);
  const busy = useRef<AbortController | null>(null);
  const voice = useRef<LiveVoice | null>(null);
  // The voice turn being said right now, one message per side, until the turn completes.
  const heard = useRef<{ id: string; text: string } | null>(null);
  const said = useRef<{ id: string; text: string } | null>(null);
  const loudness = useRef({ me: 0, assistant: 0 });

  // Read the switches when a lookup runs, so one turned off mid-conversation applies at once.
  const lookupContext = useCallback(
    (): LookupContext => ({ queryClient, today, offTools: queryClient.getQueryData<AssistantSettings>(ASSISTANT_SETTINGS_KEY)?.offTools ?? offTools }),
    [queryClient, today, offTools],
  );

  const patch = (id: string, change: Partial<ConversationMessage>) => setMessages((current) => current.map((message) => (message.id === id ? { ...message, ...change } : message)));

  const runCalls = useCallback(
    async (calls: LookupCall[]): Promise<Part[]> => {
      const context = lookupContext();
      return Promise.all(calls.map(async ({ id, name, args }) => ({ functionResponse: { id, name, response: await runLookup(name, args, context) } })));
    },
    [lookupContext],
  );

  const ask = useCallback(
    async (controller: AbortController) => {
      const replyId = crypto.randomUUID();
      let text = '';
      setMessages((current) => [...current, { id: replyId, role: 'assistant', text: '', streaming: true, via: 'chat' }]);
      try {
        const spaces = await assistantSpaces(lookupContext()).catch(() => undefined);
        for (let round = 1; round <= MAX_LOOKUP_ROUNDS; round += 1) {
          let calls: LookupCall[] = [];
          let turn: Part[] = [];
          const before = text;
          for await (const event of streamChat({ today, timeZone: timeZone(), spaces, history: recentHistory(history.current) }, controller.signal)) {
            if (event.type === 'text') {
              text += event.text;
              setState('speaking');
              patch(replyId, { text });
            } else if (event.type === 'calls') {
              calls = event.calls;
              turn = event.parts;
            } else if (event.type === 'done') turn = event.parts;
            else if (event.type === 'error') throw new Error(event.message);
          }
          const said: Part[] = text === before ? [] : [{ text: text.slice(before.length) }];
          if (calls.length === 0) {
            const parts = turn.length ? turn : said;
            if (parts.length) history.current.push({ role: 'model', parts });
            return;
          }
          if (round === MAX_LOOKUP_ROUNDS) {
            // Its last lookups would never get an answer, so only what it said is kept.
            text = text ? `${text}\n\n${GAVE_UP}` : GAVE_UP;
            history.current.push({ role: 'model', parts: [{ text }] });
            patch(replyId, { text });
            return;
          }
          history.current.push({ role: 'model', parts: turn });
          setState('thinking');
          history.current.push({ role: 'user', parts: await runCalls(calls) });
        }
      } catch (caught) {
        if (controller.signal.aborted) {
          if (text) history.current.push({ role: 'model', parts: [{ text }] });
        } else {
          setError(caught instanceof Error && caught.message ? caught.message : COULD_NOT_ANSWER);
          if (!text) setMessages((current) => current.filter(({ id }) => id !== replyId));
        }
      } finally {
        patch(replyId, { streaming: false });
      }
    },
    [today, runCalls, lookupContext],
  );

  const send = useCallback(
    (input: string) => {
      const text = input.trim();
      if (!text) return;
      if (voice.current) {
        setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', text, streaming: false, via: 'voice' }]);
        history.current.push({ role: 'user', parts: [{ text }] });
        voice.current.sendText(text);
        return;
      }
      if (busy.current) return;
      const controller = new AbortController();
      busy.current = controller;
      setError(null);
      setState('thinking');
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', text, streaming: false, via: 'chat' }]);
      history.current.push({ role: 'user', parts: [{ text }] });
      void ask(controller).finally(() => {
        if (busy.current === controller) busy.current = null;
        setState('idle');
      });
    },
    [ask],
  );

  const stop = useCallback(() => busy.current?.abort(), []);

  const clear = useCallback(() => {
    voice.current?.stop();
    busy.current?.abort();
    busy.current = null;
    history.current = [];
    setMessages([]);
    setError(null);
    setState('idle');
  }, []);

  // Ends one side's voice message and adds it to the history the chat path sends.
  const close = useCallback((side: typeof heard, role: Content['role']) => {
    const open = side.current;
    if (!open) return;
    side.current = null;
    patch(open.id, { streaming: false });
    if (open.text.trim()) history.current.push({ role, parts: [{ text: open.text }] });
  }, []);

  const grow = useCallback((side: typeof heard, role: ConversationMessage['role'], text: string) => {
    const open = side.current ?? { id: crypto.randomUUID(), text: '' };
    if (!side.current) setMessages((current) => [...current, { id: open.id, role, text: '', streaming: true, via: 'voice' }]);
    side.current = { id: open.id, text: open.text + text };
    patch(open.id, { text: side.current.text });
  }, []);

  const startVoice = useCallback(async () => {
    if (voice.current) return;
    busy.current?.abort();
    setError(null);
    const tokenInput = async () => fetchLiveToken({ today, timeZone: timeZone(), spaces: await assistantSpaces(lookupContext()).catch(() => undefined) });
    try {
      const live = await startLiveVoice({
        ...(await tokenInput()),
        context: recentHistory(history.current),
        onInput: (text) => {
          close(said, 'model');
          grow(heard, 'user', text);
          setState('listening');
        },
        onOutput: (text) => {
          close(heard, 'user');
          grow(said, 'assistant', text);
          setState('speaking');
        },
        onTurnComplete: () => {
          close(heard, 'user');
          close(said, 'model');
          setState('listening');
        },
        onLookup: async (calls: FunctionCall[]) => {
          const context = lookupContext();
          return Promise.all(calls.map(async ({ id, name = '', args = {} }) => ({ id, name, response: await runLookup(name, args, context) })));
        },
        onLevel: (value, who) => {
          loudness.current[who] = value;
          const { me, assistant } = loudness.current;
          setLevel(Math.round(Math.max(assistant, me * MIC_SCALE) * 100) / 100);
        },
        onClosed: (reason) => {
          voice.current = null;
          close(heard, 'user');
          close(said, 'model');
          setMode('chat');
          setState('idle');
          setLevel(0);
          if (reason === 'error') setError(CUT_OFF);
        },
        reconnect: tokenInput,
      });
      voice.current = live;
      setMode('voice');
      setState('listening');
    } catch (caught) {
      const micRefused = !navigator.mediaDevices || (caught instanceof DOMException && MIC_ERRORS.has(caught.name));
      setError(micRefused ? NO_MIC : caught instanceof Error && caught.message ? caught.message : COULD_NOT_ANSWER);
    }
  }, [today, lookupContext, close, grow]);

  const stopVoice = useCallback(() => voice.current?.stop(), []);

  useEffect(
    () => () => {
      busy.current?.abort();
      voice.current?.stop();
    },
    [],
  );

  return { messages, state, mode, level, error, send, stop, clear, startVoice, stopVoice };
}
