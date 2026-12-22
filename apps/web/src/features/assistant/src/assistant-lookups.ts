import type { QueryClient } from '@tanstack/react-query';
import { fetchBudget } from '@/features/budget/src/budget-api';
import { fetchDiagram } from '@/features/diagram/src/diagram-api';
import { fetchDays, fetchFitness } from '@/features/fitness/src/fitness-api';
import { fetchFocus } from '@/features/focus/src/focus-api';
import { fetchJobs } from '@/features/jobs/src/jobs-api';
import { fetchPages } from '@/features/notebook/src/pages-api';
import type { NotebookPage } from '@/features/notebook/src/page-types';
import { fetchPipelines } from '@/features/pipelines/src/pipelines-api';
import { fetchSecurity } from '@/features/security/src/security-api';
import type { Space } from '@/features/spaces/src/space-types';
import { fetchSpaces } from '@/features/spaces/src/spaces-api';
import { fetchTasks } from '@/features/tasks/src/tasks-api';
import { fetchUptime } from '@/features/uptime/src/uptime-api';
import { addDays } from '@/shared/utils/date-formatter';
import type { AssistantTool } from './assistant-api';
import {
  budgetSummary,
  diagramSummary,
  fitnessSummary,
  focusSummary,
  jobsSummary,
  pageText,
  pipelinesSummary,
  securitySummary,
  tasksSummary,
  uptimeSummary,
} from './lookup-summaries';

// Runs the lookups the model asks for, in the browser, through the same fetchers and cache keys as the tools'
// pages, so every read goes through the app's access and lock checks. A lookup never throws: whatever goes wrong
// comes back as an `error` the model can say out loud.

export type LookupContext = { queryClient: QueryClient; today: string; offTools: AssistantTool[] };
type Result = Record<string, unknown>;

const PAGE_TOOLS: AssistantTool[] = ['notebook', 'book', 'skills'];
const MAX_RANGE_DAYS = 31;

// Arguments come from the model, so each is checked; a check answers what is wrong, or null.
type Args = Record<string, unknown>;
type Check = (args: Args) => string | null;

const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const optionalText = (name: string, max: number): Check => (args) => (args[name] === undefined || (typeof args[name] === 'string' && (args[name] as string).length <= max) ? null : `${name} must be text`);
const both = (...checks: Check[]): Check => (args) => checks.map((check) => check(args)).find(Boolean) ?? null;
const spaceOnly = optionalText('spaceId', 100);
const range = both(spaceOnly, ({ from, to }) => {
  if (!isDay(from) || !isDay(to)) return 'from and to must be dates as YYYY-MM-DD';
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  return days >= 0 && days < MAX_RANGE_DAYS ? null : `from must be on or before to, at most ${MAX_RANGE_DAYS} days`;
});
const month = both(spaceOnly, (args) => (typeof args.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(args.month) ? null : 'month must be YYYY-MM'));
const pageQuery = both(spaceOnly, optionalText('query', 200));
const pageId = (args: Args) => (typeof args.pageId === 'string' && args.pageId.length > 0 && args.pageId.length <= 100 ? null : 'pageId is required');
const none: Check = () => null;

class LookupError extends Error {
  constructor(readonly result: Result) {
    super('lookup refused');
  }
}

const isOff = (tool: AssistantTool, { offTools }: LookupContext) => offTools.includes(tool);

const readableSpaces = async ({ queryClient, today }: LookupContext): Promise<Space[]> =>
  (await queryClient.fetchQuery({ queryKey: ['spaces', today], queryFn: () => fetchSpaces(today) })).filter(({ kind, tool }) => kind === 'space' && tool !== null && tool !== 'vault');

// The named space, or the only one of the tool; otherwise the model is told the choices.
async function spaceFor(tool: AssistantTool, id: string | undefined, context: LookupContext): Promise<Space> {
  const candidates = (await readableSpaces(context)).filter((space) => space.tool === tool);
  const named = id ? candidates.find((space) => space.id === id) : candidates.length === 1 ? candidates[0] : undefined;
  if (named) return named;
  if (candidates.length === 0) throw new LookupError({ error: 'no-space', tool });
  throw new LookupError({ error: 'choose-space', spaces: candidates.map(({ id: spaceId, title }) => ({ id: spaceId, name: title })) });
}

// A refused fetch on a space with a password means it isn't unlocked in this browser.
async function load<T>(space: Space, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch {
    throw new LookupError(space.locked ? { error: 'locked', space: space.title } : { error: 'failed' });
  }
}

const pagesOf = (space: Space, { queryClient }: LookupContext) =>
  load(space, () => queryClient.fetchQuery({ queryKey: ['pages', space.id], queryFn: () => fetchPages(space.id) }));

type Lookup = { tool: AssistantTool | null; check: Check; run(args: Args, context: LookupContext): Promise<Result> };

// The typed fields a lookup reads, once its check has passed.
type Checked = { spaceId?: string; from: string; to: string; month: string; query?: string; pageId: string };

const lookup = (tool: AssistantTool | null, check: Check, run: (args: Checked, context: LookupContext) => Promise<Result>): Lookup => ({
  tool,
  check,
  run: (args, context) => run(args as unknown as Checked, context),
});

// One space of a tool, loaded and summarised, with the space's name so the model can say where it looked.
const spaceLookup = (tool: AssistantTool, check: Check, read: (space: Space, args: Checked, context: LookupContext) => Promise<Result>) =>
  lookup(tool, check, async (args, context) => {
    const space = await spaceFor(tool, args.spaceId, context);
    return { space: space.title, ...(await load(space, () => read(space, args, context))) };
  });

const LOOKUPS: Record<string, Lookup> = {
  list_spaces: lookup(null, none, async (_args, context) => ({
    spaces: (await readableSpaces(context))
      .filter(({ tool }) => !isOff(tool as AssistantTool, context))
      .map(({ id, title, tool, shared, locked }) => ({ id, name: title, tool, shared, locked })),
  })),

  get_tasks: spaceLookup('list', range, async (space, { from, to }, { queryClient, today }) => {
    const tasks = await queryClient.fetchQuery({ queryKey: ['tasks', space.id, from, to, today], queryFn: () => fetchTasks({ spaceId: space.id, from, to, today }) });
    return tasksSummary(tasks, from, to, today);
  }),

  get_budget: spaceLookup('budget', month, async (space, { month }, { queryClient, today }) =>
    budgetSummary(await queryClient.fetchQuery({ queryKey: ['budget', space.id], queryFn: () => fetchBudget(space.id) }), month, today),
  ),

  get_fitness: spaceLookup('fitness', range, async (space, { from, to }, { queryClient, today }) => {
    const [fitness, days] = await Promise.all([
      queryClient.fetchQuery({ queryKey: ['fitness', space.id], queryFn: () => fetchFitness(space.id) }),
      queryClient.fetchQuery({ queryKey: ['fitness-days', space.id, from, to], queryFn: () => fetchDays(space.id, from, to) }),
    ]);
    return fitnessSummary(fitness, days, from, to, today);
  }),

  get_jobs: spaceLookup('jobs', spaceOnly, async (space, _args, { queryClient, today }) =>
    jobsSummary(await queryClient.fetchQuery({ queryKey: ['jobs', space.id], queryFn: () => fetchJobs(space.id) }), today),
  ),

  get_diagram: spaceLookup('diagram', spaceOnly, async (space, _args, { queryClient }) =>
    diagramSummary((await queryClient.fetchQuery({ queryKey: ['diagram', space.id], queryFn: () => fetchDiagram(space.id) })).dbml),
  ),

  get_pipelines: spaceLookup('pipelines', spaceOnly, async (space, _args, { queryClient }) =>
    pipelinesSummary(await queryClient.fetchQuery({ queryKey: ['pipelines', space.id], queryFn: () => fetchPipelines(space.id) }), new Date()),
  ),

  get_uptime: spaceLookup('uptime', spaceOnly, async (space, _args, { queryClient }) =>
    uptimeSummary(await queryClient.fetchQuery({ queryKey: ['uptime', space.id], queryFn: () => fetchUptime(space.id) })),
  ),

  get_focus: spaceLookup('focus', spaceOnly, async (space, _args, { queryClient, today }) => {
    const from = addDays(today, -6);
    return focusSummary(await queryClient.fetchQuery({ queryKey: ['focus', space.id, from, today], queryFn: () => fetchFocus(space.id, from, today) }), today);
  }),

  get_security: spaceLookup('security', spaceOnly, async (space, _args, { queryClient }) =>
    securitySummary((await queryClient.fetchQuery({ queryKey: ['security', space.id], queryFn: () => fetchSecurity(space.id) })).findings),
  ),

  find_pages: lookup(null, pageQuery, async ({ spaceId: id, query }, context) => {
    if (PAGE_TOOLS.every((tool) => isOff(tool, context))) return { error: 'off', tool: PAGE_TOOLS.join(', ') };
    const spaces = (await readableSpaces(context)).filter(({ tool }) => PAGE_TOOLS.includes(tool as AssistantTool) && !isOff(tool as AssistantTool, context));
    const searched = id ? spaces.filter((space) => space.id === id) : spaces;
    if (id && searched.length === 0) throw new LookupError({ error: 'choose-space', spaces: spaces.map(({ id: spaceId, title }) => ({ id: spaceId, name: title })) });
    const words = query?.toLowerCase().trim() ?? '';
    const found = await Promise.all(searched.map(async (space) => (await pagesOf(space, context)).map((page) => ({ page, space }))));
    return {
      pages: found
        .flat()
        .filter(({ page }) => page.title.toLowerCase().includes(words))
        .slice(0, 50)
        .map(({ page, space }) => ({ id: page.id, title: page.title, space: space.title })),
    };
  }),

  // Looks through every page space, so a page in a switched-off tool is refused rather than "not found".
  read_page: lookup(null, pageId, async ({ pageId }, context) => {
    const spaces = (await readableSpaces(context)).filter(({ tool }) => PAGE_TOOLS.includes(tool as AssistantTool));
    for (const space of spaces) {
      let pages: NotebookPage[];
      try {
        pages = await pagesOf(space, context);
      } catch {
        continue;
      }
      const page = pages.find(({ id }) => id === pageId);
      if (!page) continue;
      if (isOff(space.tool as AssistantTool, context)) return { error: 'off', tool: space.tool };
      return { title: page.title, space: space.title, ...pageText(page.content as Parameters<typeof pageText>[0]) };
    }
    return { error: 'not-found' };
  }),
};

export async function runLookup(name: string, args: Record<string, unknown>, context: LookupContext): Promise<Result> {
  const found = Object.hasOwn(LOOKUPS, name) ? LOOKUPS[name] : undefined;
  if (!found) return { error: 'unknown' };
  if (found.tool && isOff(found.tool, context)) return { error: 'off', tool: found.tool };
  const input = args && typeof args === 'object' ? args : {};
  const problem = found.check(input);
  if (problem) return { error: 'bad-arguments', detail: problem };
  try {
    return await found.run(input, context);
  } catch (error) {
    if (error instanceof LookupError) return error.result;
    console.error('Assistant lookup failed', error);
    return { error: 'failed' };
  }
}
