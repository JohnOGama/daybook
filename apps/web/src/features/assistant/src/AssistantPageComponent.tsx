'use client';

import { ArrowUp, Mic, MicOff, Square } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/utils/cn';
import { type ConversationState, useAssistantConversation } from '../hooks/useAssistantConversation';
import { ThinkingDotsComponent } from './ThinkingDotsComponent';

const SUGGESTIONS = ["What's on today?", "How's my budget this month?", 'Did the deploy pass?'];

const STATUS: Record<ConversationState, string> = {
  idle: 'Ready when you are',
  thinking: 'Thinking…',
  listening: 'Listening…',
  speaking: 'Speaking…',
};

export function greeting(hour: number): string {
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  return `Good ${part}. What can I help with?`;
}

// The assistant's own page: type or talk, one conversation. Empty, it shows the large dots, a greeting and
// suggestions; once a conversation starts, the dots move to the top and the messages fill the page.
export function AssistantPageComponent() {
  const { messages, state, mode, level, error, send, stop, clear, startVoice, stopVoice } = useAssistantConversation();
  const [draft, setDraft] = useState('');
  const [hello] = useState(() => greeting(new Date().getHours()));
  const log = useRef<HTMLDivElement>(null);
  const started = messages.length > 0;
  const voice = mode === 'voice';
  const replying = !voice && (state === 'thinking' || state === 'speaking');
  const shown = messages.filter(({ text, streaming }) => text || !streaming);

  useEffect(() => {
    const element = log.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    send(draft);
    setDraft('');
  }

  const dots = <ThinkingDotsComponent thinking={state === 'thinking'} level={level} size={started ? 'small' : 'large'} label={STATUS[state]} />;
  const statusLine = (
    <p role="status" className="text-[13px] text-muted-foreground">
      {STATUS[state]}
    </p>
  );

  return (
    <div className="flex h-full min-h-0 flex-col items-center px-4 pt-8 pb-10 md:px-6">
      {started ? (
        <>
          <div className="flex w-full max-w-2xl items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              {dots}
              {statusLine}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={clear}>
              Clear
            </Button>
          </div>
          <div ref={log} role="log" aria-label="Conversation" className="mt-6 flex w-full max-w-2xl flex-1 flex-col gap-4 overflow-y-auto pb-4">
            {shown.map(({ id, role, text, streaming }) => (
              <div
                key={id}
                data-role={role}
                className={cn(
                  'text-[15px] leading-relaxed whitespace-pre-line',
                  role === 'user' ? 'max-w-[85%] self-end rounded-2xl bg-secondary px-4 py-2.5' : 'max-w-full self-start',
                )}
              >
                {text}
                {streaming && <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse bg-foreground/70" />}
              </div>
            ))}
          </div>
        </>
      ) : (
        <section aria-label="Assistant" className="flex w-full flex-1 flex-col items-center justify-center gap-10 py-10">
          {dots}
          <div className="flex flex-col items-center gap-2.5 text-center">
            {statusLine}
            <h1 className="text-2xl font-medium tracking-tight md:text-3xl">{hello}</h1>
          </div>
        </section>
      )}

      <div className="flex w-full max-w-2xl flex-col gap-3.5">
        {error && (
          <p role="alert" className="text-center text-sm text-pretty text-destructive">
            {error}
          </p>
        )}
        {!started && (
          <div className="flex flex-wrap justify-center gap-2">
            {SUGGESTIONS.map((suggestion) => (
              <Button key={suggestion} type="button" variant="outline" size="sm" className="rounded-full font-normal text-foreground/90" onClick={() => send(suggestion)}>
                {suggestion}
              </Button>
            ))}
          </div>
        )}
        <form onSubmit={handleSubmit} className="flex items-center gap-2 rounded-full border bg-popover py-1.5 pr-1.5 pl-5 focus-within:border-foreground/30">
          <Input
            aria-label="Ask the assistant"
            placeholder="Ask anything"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="h-10 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          {voice ? (
            <Button type="button" size="icon" aria-label="Stop talking" className="size-10 shrink-0 rounded-full" onClick={stopVoice}>
              <MicOff aria-hidden />
            </Button>
          ) : (
            <Button type="button" size="icon" variant="ghost" aria-label="Talk" className="size-10 shrink-0 rounded-full" onClick={() => void startVoice()}>
              <Mic aria-hidden />
            </Button>
          )}
          {replying ? (
            <Button type="button" size="icon" aria-label="Stop" className="size-10 shrink-0 rounded-full" onClick={stop}>
              <Square aria-hidden className="fill-current" />
            </Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send" className="size-10 shrink-0 rounded-full">
              <ArrowUp aria-hidden />
            </Button>
          )}
        </form>
      </div>
    </div>
  );
}
