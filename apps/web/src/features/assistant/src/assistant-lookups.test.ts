import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Space } from '@/features/spaces';
import { assistantSpaces, type LookupContext, runLookup } from './assistant-lookups';

const api = vi.hoisted(() => ({
  fetchSpaces: vi.fn(),
  fetchTasks: vi.fn(),
  fetchPages: vi.fn(),
  fetchBudget: vi.fn(),
  fetchFitness: vi.fn(),
  fetchDays: vi.fn(),
}));
vi.mock('@/features/spaces/src/spaces-api', () => ({ fetchSpaces: api.fetchSpaces }));
vi.mock('@/features/tasks/src/tasks-api', () => ({ fetchTasks: api.fetchTasks }));
vi.mock('@/features/notebook/src/pages-api', () => ({ fetchPages: api.fetchPages }));
vi.mock('@/features/budget/src/budget-api', () => ({ fetchBudget: api.fetchBudget }));
vi.mock('@/features/fitness/src/fitness-api', () => ({ fetchFitness: api.fetchFitness, fetchDays: api.fetchDays }));

const space = (id: string, title: string, tool: Space['tool'], extra: Partial<Space> = {}): Space =>
  ({ id, parentId: null, kind: 'space', title, tool, carryOver: true, locked: false, createdAt: '', openToday: 0, access: 'owner', shared: false, ownerId: 'u1', ownerName: null, ...extra }) as Space;

const emptyBudget = { currency: 'USD', lowBalance: 0, rates: {}, accounts: [], categories: [], entries: [], schedules: [], goals: [], contributions: [], receiptEntryIds: [], aiEnabled: true };

let context: LookupContext;

beforeEach(() => {
  for (const fetcher of Object.values(api)) fetcher.mockReset();
  api.fetchSpaces.mockResolvedValue([
    space('money', 'Money', 'budget'),
    space('gym', 'Gym', 'fitness'),
    space('gym2', 'Run club', 'fitness', { shared: true }),
    space('safe', 'Safe', 'vault'),
    { ...space('folder', 'Work', null), kind: 'folder' },
    space('book', 'Novel', 'book', { locked: true }),
    space('notes', 'Notes', 'notebook'),
  ]);
  api.fetchBudget.mockResolvedValue(emptyBudget);
  context = { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }), today: '2026-12-22', offTools: [] };
});

describe('runLookup', () => {
  it('refuses a switched-off tool without fetching', async () => {
    expect(await runLookup('get_budget', { month: '2026-12' }, { ...context, offTools: ['budget'] })).toEqual({ error: 'off', tool: 'budget' });
    expect(api.fetchBudget).not.toHaveBeenCalled();
  });

  it('uses the only space of a tool when none is named, reads every one when there are several, and says when there is none', async () => {
    expect(await runLookup('get_budget', { month: '2026-12' }, context)).toMatchObject({ space: 'Money', currency: 'USD' });
    expect(api.fetchBudget).toHaveBeenCalledWith('money');
    api.fetchFitness.mockResolvedValue({ profile: { sex: null, birthDate: null, heightMm: null, macros: { method: 'preset' } }, weights: [], mealPlans: [], templates: [], aiEnabled: true });
    api.fetchDays.mockResolvedValue({ logs: [], workouts: [], water: [] });
    expect(await runLookup('get_fitness', { from: '2026-12-20', to: '2026-12-22' }, context)).toEqual({
      spaces: [
        { space: 'Gym', targets: null, days: [] },
        { space: 'Run club', targets: null, days: [] },
      ],
    });
    expect(await runLookup('get_fitness', { spaceId: 'nope', from: '2026-12-20', to: '2026-12-22' }, context)).toEqual({
      error: 'choose-space',
      spaces: [
        { id: 'gym', name: 'Gym' },
        { id: 'gym2', name: 'Run club' },
      ],
    });
    expect(await runLookup('get_jobs', {}, context)).toEqual({ error: 'no-space', tool: 'jobs' });
  });

  it('keeps going when one of several spaces is locked', async () => {
    api.fetchFitness.mockImplementation(async (id: string) => {
      if (id === 'gym2') throw new Error('locked');
      return { profile: { sex: null, birthDate: null, heightMm: null, macros: { method: 'preset' } }, weights: [], mealPlans: [], templates: [], aiEnabled: true };
    });
    api.fetchDays.mockResolvedValue({ logs: [], workouts: [], water: [] });
    api.fetchSpaces.mockResolvedValue([space('gym', 'Gym', 'fitness'), space('gym2', 'Run club', 'fitness', { locked: true })]);
    expect(await runLookup('get_fitness', { from: '2026-12-20', to: '2026-12-22' }, context)).toEqual({
      spaces: [
        { space: 'Gym', targets: null, days: [] },
        { error: 'locked', space: 'Run club' },
      ],
    });
  });

  it('fetches the space list once for several lookups in a row', async () => {
    await runLookup('get_budget', { month: '2026-12' }, context);
    await runLookup('list_spaces', {}, context);
    await assistantSpaces(context);
    expect(api.fetchSpaces).toHaveBeenCalledTimes(1);
  });

  it('lists spaces without vaults, folders or switched-off tools, saying which are locked and shared', async () => {
    expect(await runLookup('list_spaces', {}, { ...context, offTools: ['notebook'] })).toEqual({
      spaces: [
        { id: 'money', name: 'Money', tool: 'budget', shared: false, locked: false },
        { id: 'gym', name: 'Gym', tool: 'fitness', shared: false, locked: false },
        { id: 'gym2', name: 'Run club', tool: 'fitness', shared: true, locked: false },
        { id: 'book', name: 'Novel', tool: 'book', shared: false, locked: true },
      ],
    });
  });

  it('answers an unknown lookup and bad arguments without throwing', async () => {
    expect(await runLookup('delete_everything', {}, context)).toEqual({ error: 'unknown' });
    expect(await runLookup('get_tasks', { from: 'tomorrow' }, context)).toMatchObject({ error: 'bad-arguments' });
    expect(await runLookup('get_fitness', { spaceId: 'gym', from: '2026-01-01', to: '2026-12-22' }, context)).toMatchObject({ error: 'bad-arguments' });
  });

  it('says a locked space is locked when its fetch is refused, and failed otherwise', async () => {
    api.fetchPages.mockRejectedValue(new Error('Could not load this notebook'));
    expect(await runLookup('find_pages', { spaceId: 'book' }, context)).toEqual({ error: 'locked', space: 'Novel' });
    expect(await runLookup('find_pages', { spaceId: 'notes' }, context)).toEqual({ error: 'failed' });
  });

  it('finds pages by title and reads one, refusing a page from a switched-off page tool', async () => {
    api.fetchPages.mockImplementation(async (spaceId: string) =>
      spaceId === 'notes'
        ? [{ id: 'p1', title: 'Shopping list', content: { type: 'doc', content: [{ type: 'text', text: 'Milk' }] }, createdAt: '', version: 1 }]
        : [{ id: 'p2', title: 'Chapter one', content: null, createdAt: '', version: 1 }],
    );
    expect(await runLookup('find_pages', { query: 'shop' }, context)).toEqual({ pages: [{ id: 'p1', title: 'Shopping list', space: 'Notes' }] });
    expect(await runLookup('read_page', { pageId: 'p1' }, context)).toEqual({ title: 'Shopping list', space: 'Notes', text: 'Milk', cut: false });
    expect(await runLookup('read_page', { pageId: 'p2' }, { ...context, offTools: ['book'] })).toEqual({ error: 'off', tool: 'book' });
    expect(await runLookup('read_page', { pageId: 'nope' }, context)).toEqual({ error: 'not-found' });
  });
});
