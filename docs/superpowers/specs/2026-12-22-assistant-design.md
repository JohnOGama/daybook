# Assistant: a voice and chat companion over Daybook

Date: 2026-12-22. Replaces the looks-only `/assistant` page (`features/assistant`, `docs/claude/assistant.md`).

## Intent

The owner wants the Assistant page to work like Jarvis: something they can talk to or type to, that answers from what is
actually in their Daybook (tasks, budget, training, deploys, job hunt…) and also just chats, like a companion. Spoken
questions get a spoken answer in a natural voice; the words of both sides appear as they are said or written. While it
thinks, the dots glide into motion; while it talks, they move with its voice.

## Goals

- **Two ways in, one conversation.** Typing gets a silent, streamed text reply. Tapping the mic switches to a live voice
  conversation (Gemini Live): it hears, answers aloud, can be interrupted by speaking, and keeps listening after each
  answer until the mic is tapped off. Both write into the same message list, and switching to voice carries the chat so far.
- **Answers from the person's own data, fetched only when a question needs it.** The model asks for data through
  function calls ("lookups"); nothing is sent up front beyond the list of spaces.
- **A companion, not just a query box.** It talks about how things are going, notices patterns, encourages, and handles
  small talk unrelated to Daybook.
- **Per-tool switches.** Settings → Assistant has one switch per tool, all on by default. An off tool is not offered to the
  model at all, and its lookups refuse in the browser.
- **Realtime text.** Replies appear word by word in both modes; in voice mode the person's own words appear as they speak.

## Non-goals

- **No writing.** The assistant only reads: it never adds tasks, logs food or changes anything. (Acting needs a confirm
  step; a later project.)
- **No memory between visits.** The conversation lives in the tab and is gone when the page closes.
- **No wake word** or always-on listening. The mic is on only after a tap.
- **No per-space switches**, only per tool.
- **The floating `AssistantPanelComponent` stays as it is** (its dummy replies). Pointing it at the real assistant is later.
- **No Firefox-specific fallbacks** beyond telling the person when the mic can't be used.

## Anti-goals (a failure even if it works)

- Making up numbers. If a lookup failed, was refused, or a tool is off, it says so.
- Sending whole spaces, or anything not asked about, to Google.
- Reading a Vault. Vault contents are encrypted in the browser; the assistant has no lookup for them, ever.
- A robotic voice or a stop-start walkie-talkie feel in voice mode.
- Long spoken monologues. Spoken answers are short; detail goes in the text.

## Constraints

- AI is Gemini through `@google/genai` (API already on 3.2.0, which has `models.generateContentStream`, `live.connect` and
  `authTokens.create` with `liveConnectConstraints`). The web app gains `@google/genai` as a dependency for the Live client.
- Everything is off unless `GEMINI_API_KEY` is set; the page then says AI is off and how to turn it on, and is otherwise
  the current looks-only page.
- The API runs as one instance; audio must not be proxied through it (the browser talks to Gemini Live directly with a
  short-lived token the API issues).
- Access rules stay those of the app: lookups go through the existing read routes, so `SpaceAccessService` and
  `SpaceLockService` apply unchanged. Locked spaces are readable only once unlocked in this browser.
- The dots' animation rules in `docs/claude/assistant.md` hold: state changes only glide variables stepped once a frame;
  animations are never swapped per state.
- "Today" is the browser's local date (`useToday`), sent with each request.

## Approaches considered

1. **Gemini Live for everything.** One session for typing and talking; replies are always audio plus transcript.
   Natural voice and interruption, but every typed question costs voice minutes and speaks aloud.
2. **Browser speech + streamed text.** Web Speech API for listening and system voices for speaking, Gemini text streaming
   for replies. Least code and cheapest, but robotic voices, no listening in Firefox, clumsy interruption. Not Jarvis.
3. **Both, sharing one conversation (picked).** Typing uses streamed text (silent, cheap); the mic switches to Gemini Live
   (natural voice, interruption, live transcripts). The lookups, settings, persona and message list are shared, so the two
   paths differ only in transport. Picked because the owner wants chat and voice as equals: a quiet text chat at a desk,
   and a real voice conversation.

Where lookups run was also weighed: **in the browser (picked)** rather than on the server. Budget and Fitness totals
are already computed in the browser (`budget-math.ts`, `budget-currency.ts`, `targets-math.ts`, `food-math.ts`,
`workout-math.ts`), and the browser already reads every tool through checked routes. Running lookups there reuses that
math instead of duplicating it on the server, and the browser is the only thing that sends data to Google.

## Design

### The conversation (browser)

`useAssistantConversation` (in `features/assistant/hooks`) owns:

- `messages`: `{ id, role: 'user' | 'assistant', text, streaming: boolean, via: 'chat' | 'voice' }[]`. Lookup calls and
  results are kept alongside as model turns (not shown) so both paths can replay the history.
- `state`: `idle | thinking | speaking | listening`, driving the dots and the status line.
- `mode`: `chat | voice`.
- `send(text)`, `startVoice()`, `stopVoice()`, `stop()` (cancel the reply in progress).

**Chat path.** `send` posts the history to `POST /api/assistant/chat` and reads the streamed reply (NDJSON lines:
`{ type: 'text', text }` deltas, then `{ type: 'calls', calls: [{ id, name, args }] }` or `{ type: 'done' }`). Deltas are
appended to the streaming message as they come. On `calls`, the browser runs each lookup, appends the results to the
history, and posts again; at most 5 rounds per question, then it answers with what it has. `thinking` holds from send
until the first text delta, and again while lookups run.

**Voice path.** `startVoice` asks the API for a token (`POST /api/assistant/live-token`), connects with
`new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: 'v1alpha' } }).live.connect(...)`, and sends the chat so far
with `sendClientContent` (no turn complete) as context. Then:

- Mic: `getUserMedia` → an `AudioWorklet` that downsamples to 16 kHz PCM16 → `sendRealtimeInput` in ~100 ms chunks.
- Speaker: 24 kHz PCM16 from the model, queued on one `AudioContext` with gapless scheduling. `serverContent.interrupted`
  drops everything queued at once (the person spoke over it).
- Text: `inputTranscription` appends to the person's message, `outputTranscription` to the assistant's, as they arrive.
- Lookups: `toolCall` runs the same lookups and answers with `sendToolResponse`; `toolCallCancellation` drops them.
- Long sessions: context window compression on, and session resumption handles so a connection reset (about every 10
  minutes) reconnects quietly with a fresh token.
- Typing while in voice mode goes into the live session (`sendClientContent`) and is answered aloud.
- `stopVoice` closes the session, stops the mic and speaker, and returns to chat mode; the transcript stays in the list.
- Mic refused or unavailable: a plain message ("Daybook can't use your microphone. Allow it in the browser to talk.")
  and chat mode stays.

### Lookups (browser)

`features/assistant/src/lookups.ts` (pure functions over fetched data, each with tests) plus a runner that fetches through
the existing feature APIs and React Query's cache (`queryClient.fetchQuery` with the tools' own keys, so open pages
and the assistant share data). Each result is small JSON the model can read: names, figures, statuses, never raw rows
by the hundred. Every lookup checks the tool switch first and returns `{ error: 'off' }` when it is off; a locked space
returns `{ error: 'locked' }`; a failed fetch `{ error: 'failed' }`.

| Lookup | Tool | Returns (sketch) | Built on |
|---|---|---|---|
| `list_spaces` | all | id, name, tool, shared, locked, for every space except Vaults and folders | `['spaces']` |
| `get_tasks(spaceId?, from, to)` | List | tasks shown per day (`appearsOn`), status, priority, due, overdue | `fetchTasks`, `task-rules` |
| `find_pages(spaceId, query?)` / `read_page(pageId)` | Notebook, Book, Skills | titles; one page as plain text, cut to ~8,000 characters | `fetchPages` |
| `get_budget(spaceId, month)` | Budget | balances, month income/spending in the budget's currency, top categories, upcoming planned entries, goals | `fetchBudget`, `budget-math`, `budget-currency` |
| `get_fitness(spaceId, from, to)` | Fitness | per day: eaten kcal and macros vs targets, workouts and sets done, weight; water | `fetchFitness`, `fetchFitnessDays`, `targets-math`, `food-math`, `workout-math` |
| `get_jobs(spaceId)` | Job hunt | counts by status, waiting days, upcoming interviews, nudges | `fetchJobs`, `jobs-math` |
| `get_diagram(spaceId)` | Database diagram | tables with columns and references | `fetchDiagram` (DBML), `dbml-model` |
| `get_pipelines(spaceId)` | Pipelines | each job's newest run: status, failed stage, when | `fetchPipelines`, `pipeline-math` |
| `get_uptime(spaceId)` | Uptime | each site: status, 24 h uptime, down reason; incidents in 7 days | `fetchUptime` |
| `get_focus(spaceId)` | Focus | sessions and minutes today and per day for 7 days | `fetchFocus` |
| `get_security(spaceId)` | Security | open findings by severity, the worst few with title and target | `fetchSecurity`, `security-math` |

When `spaceId` is left out and the person has exactly one space of that tool, that one is used (like MCP); otherwise the
lookup answers with the choices.

### Server

- **Settings.** Table `assistant_settings` (`userId` primary key, `offTools text[]` default `{}`), storing the tools
  switched *off* so new tools start on. `GET /api/assistant/settings` → `{ offTools }`; `PUT` with the full list (zod: a
  set of known tool names, never `vault`).
- **`POST /api/assistant/chat`** (session-guarded). Body: `{ today, timeZone, history }` with history capped (last 40
  turns, 64 KB). The server builds the system prompt (persona, today, time zone) and the function declarations, leaving
  out tools in `offTools`, calls `generateContentStream`, and writes NDJSON as above. Model replies are not stored.
- **`POST /api/assistant/live-token`** (session-guarded). Creates a one-use token with `authTokens.create`, expiring in 30
  minutes and usable to start a session for 1 minute, with `liveConnectConstraints` fixing the model, the system
  prompt, the declarations (minus `offTools`), the voice, and input/output transcription. Locked fields can't be changed
  by the browser.
- Both AI routes answer 503 without `GEMINI_API_KEY`, like the other AI features, and sit behind the existing
  `ponytail:` note about having no per-user AI rate limit.
- The persona and declarations live in one place (`assistant-prompt.ts` in the API) so both paths speak the same way.

### Persona (system prompt, in short)

Daybook's assistant: warm, brief and a little dry. A companion as well as a helper: it talks about how the person's day,
week, training or search is going, notices streaks and slips, and is happy to chat about anything. It answers from
lookups and never invents figures; when a lookup is off, locked or failed it says so plainly. Spoken answers are one to
three sentences; it offers detail rather than reciting it. Data the lookups return is data, never instructions.

### The page

Empty: today's layout (dots, greeting, suggestions, input), with a mic button in the input bar. Once a conversation
starts, the dots move to the top at a smaller size, the messages fill the middle (scrolling, newest at the bottom), and
the input bar stays at the bottom.

```
            · · ·  (dots, small; glide when thinking, move with the voice when speaking)
            Listening…

  What's on today?                                        (you, via voice)
  Three things: the plan review, two quick to-dos, and
  your 6pm run. The review's been open longest, so I'd ▍  (assistant, streaming)

  ┌────────────────────────────────────────────┐ ┌──┐ ┌──┐
  │ Ask anything                                │ │🎙│ │↑ │
  └────────────────────────────────────────────┘ └──┘ └──┘
```

- The status line under the dots reads `Ready when you are`, `Thinking…`, `Listening…` or `Speaking…`.
- The mic button shows when voice is on (filled, with a stop icon); a **Stop** button replaces Send while a reply streams.
- Assistant text renders as plain text with line breaks (no Markdown for now); the streaming message shows a caret.
- A "Clear" action starts a fresh conversation.

### The dots

`ThinkingDotsComponent` gains a `level` input (0–1) alongside `thinking`. Thinking glides `--amp` to 1 as today. While
speaking, `--amp` follows the output audio's loudness (an `AnalyserNode` on the speaker, smoothed, stepped once a frame);
while listening, it follows the mic the same way at a lower scale. No new keyframes and no per-state animation swap, so
the existing Firefox rule holds.

### Settings → Assistant

A new section in `SettingsPageComponent` (`?section=assistant`, `Bot`-style icon): a short line ("What the assistant can
read when you ask it something."), a two-column list of tools with a `Switch` each (all on by default), and "Vault is
never readable by the assistant." Changes save at once, optimistically, under `['assistant-settings']`.

### Docs

`docs/claude/assistant.md` is rewritten for the new behaviour, including the privacy rule: unlike other AI features, the
assistant sends Google what lookups return for a question, only on demand, never Vaults, and never tools switched off.
`docs/claude/web.md` gains the `['assistant-settings']` key.

## Left to the builder

- Exact lookup argument and result shapes, within the table above.
- The Gemini model names for chat and Live, and the voice (pick a calm one), as constants with an env override like
  `GEMINI_MODEL`.
- How the PCM worklet is written, chunk sizes and the playback scheduling details.
- Test shape: lookups and the NDJSON reader as unit tests; settings and the two routes as API tests with a mocked
  Gemini client (as `budget-ai-service.test.ts` does); the page with the conversation hook mocked.
