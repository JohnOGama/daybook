import { describe, expect, it } from 'vitest';
import type { Budget, BudgetEntry } from '@/features/budget/src/budget-types';
import { DEFAULT_PROFILE, type Fitness, type FoodLog, type Workout } from '@/features/fitness/src/fitness-types';
import type { Job } from '@/features/jobs/src/jobs-types';
import type { PipelineRun } from '@/features/pipelines/src/pipelines-types';
import type { FindingRow } from '@/features/security/src/security-types';
import type { Task } from '@/features/tasks/src/task-types';
import type { MonitorRow } from '@/features/uptime/src/uptime-types';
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

const TODAY = '2026-12-22';

const task = (title: string, day: string, extra: Partial<Task> = {}): Task => ({
  id: title,
  parentId: null,
  title,
  status: 'todo',
  highPriority: false,
  finished: false,
  day,
  plannedDay: null,
  completedOn: null,
  dueDay: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  subtasks: [],
  ...extra,
});

describe('tasksSummary', () => {
  it('groups tasks by the day they show on, marking overdue and finished ones', () => {
    const tasks = [
      task('Plan review', TODAY, { highPriority: true, plannedDay: '2026-12-20', dueDay: '2026-12-21', subtasks: [task('Slides', TODAY)] }),
      task('Run', TODAY, { finished: true, completedOn: TODAY }),
      task('Dentist', '2026-12-23'),
    ];
    expect(tasksSummary(tasks, TODAY, '2026-12-23', TODAY)).toEqual({
      days: [
        {
          day: TODAY,
          tasks: [
            { title: 'Plan review', status: 'todo', highPriority: true, finished: false, due: '2026-12-21', overdue: true, subtasks: 1 },
            { title: 'Run', status: 'todo', highPriority: false, finished: true, due: null, overdue: false, subtasks: 0 },
          ],
        },
        { day: '2026-12-23', tasks: [{ title: 'Dentist', status: 'todo', highPriority: false, finished: false, due: null, overdue: false, subtasks: 0 }] },
      ],
    });
  });
});

const entry = (id: string, extra: Partial<BudgetEntry>): BudgetEntry => ({
  id,
  kind: 'expense',
  amount: 0,
  accountId: 'bank',
  toAccountId: null,
  categoryId: null,
  day: TODAY,
  note: '',
  toAmount: null,
  icon: null,
  scheduleId: null,
  occurrenceDay: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});
const account = (id: string, name: string, openingBalance: number, currency: string | null = null) => ({
  id,
  name,
  type: 'bank' as const,
  openingBalance,
  aprBps: null,
  dueDay: null,
  minimumPayment: null,
  currency,
  icon: null,
});

describe('budgetSummary', () => {
  it('leaves planned entries out of balances and totals, and converts other currencies', () => {
    const budget = {
      currency: 'USD',
      lowBalance: 0,
      rates: { EUR: 1.1 },
      accounts: [account('bank', 'Bank', 100_00), account('euro', 'Euro card', 10_00, 'EUR')],
      categories: [{ id: 'food', name: 'Food', kind: 'expense', monthlyLimit: null }],
      entries: [
        entry('pay', { kind: 'income', amount: 50_00, day: '2026-12-01' }),
        entry('lunch', { amount: 20_00, categoryId: 'food', day: '2026-12-10' }),
        entry('coffee', { amount: 5_00, day: '2026-12-11' }),
        entry('rent', { amount: 70_00, day: '2026-12-28', note: 'Rent' }),
      ],
      schedules: [],
      goals: [{ id: 'trip', name: 'Trip', target: 100_00, targetDay: null }],
      contributions: [{ id: 'c1', goalId: 'trip', amount: 30_00, day: '2026-12-02', note: '' }],
      receiptEntryIds: [],
      aiEnabled: true,
    } as Budget;
    expect(budgetSummary(budget, '2026-12', TODAY)).toEqual({
      currency: 'USD',
      accounts: [
        { name: 'Bank', balance: 125_00, currency: 'USD' },
        { name: 'Euro card', balance: 10_00, currency: 'EUR' },
      ],
      totalBalance: 136_00,
      month: { income: 50_00, spending: 25_00, net: 25_00 },
      topCategories: [
        { name: 'Food', spent: 20_00 },
        { name: 'Uncategorised', spent: 5_00 },
      ],
      upcoming: [{ day: '2026-12-28', note: 'Rent', kind: 'expense', amount: 70_00 }],
      goals: [{ name: 'Trip', saved: 30_00, target: 100_00 }],
    });
  });
});

const log = (day: string, kcal: number, eaten: boolean): FoodLog =>
  ({ id: `${day}-${kcal}`, day, meal: 'lunch', eaten, kcal, proteinMg: 10_000, carbsMg: 20_000, fatMg: 5_000 }) as FoodLog;
const set = (done: boolean) => ({ reps: 8, weightG: 60_000, seconds: null, meters: null, done });

describe('fitnessSummary', () => {
  it('counts only eaten food and done sets, and leaves empty days out', () => {
    const fitness = { profile: DEFAULT_PROFILE, weights: [{ day: '2026-12-20', weightG: 80_500 }], mealPlans: [], templates: [], aiEnabled: true } as Fitness;
    const workout: Workout = { id: 'w', day: '2026-12-21', name: 'Push', items: [{ exerciseId: null, name: 'Bench', kind: 'weight', primary: [], secondary: [], sets: [set(true), set(false)] }] };
    const days = { logs: [log('2026-12-20', 500, true), log('2026-12-20', 300, false), log('2026-12-21', 200, false)], workouts: [workout], water: [{ day: '2026-12-22', glasses: 3 }] };
    expect(fitnessSummary(fitness, days, '2026-12-19', TODAY, TODAY)).toEqual({
      targets: null,
      days: [
        { day: '2026-12-20', eaten: { kcal: 500, proteinG: 10, carbsG: 20, fatG: 5 }, workouts: [], weightKg: 80.5, water: 0 },
        { day: '2026-12-21', eaten: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }, workouts: [{ name: 'Push', setsDone: 1, sets: 2 }], weightKg: null, water: 0 },
        { day: TODAY, eaten: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }, workouts: [], weightKg: null, water: 3 },
      ],
    });
  });
});

const job = (role: string, extra: Partial<Job>): Job =>
  ({ id: role, role, company: 'Acme', status: 'saved', events: [], nextStepDay: null, nextStepNote: null, nextStepAt: null, match: null, ...extra }) as Job;

describe('jobsSummary', () => {
  it('an interview only counts while the job is in Interviewing', () => {
    const jobs = [
      job('Engineer', { status: 'interviewing', nextStepDay: '2026-12-24', nextStepNote: 'Panel' }),
      job('Designer', { status: 'rejected', nextStepDay: '2026-12-26' }),
      job('Writer', { status: 'applied', events: [{ kind: 'status', status: 'applied', day: '2026-11-01' }] }),
    ];
    expect(jobsSummary({ profile: { cvText: null, cvUpdatedAt: null }, jobs, aiEnabled: true }, TODAY)).toEqual({
      byStatus: { all: 3, saved: 0, applied: 1, interviewing: 1, offer: 0, rejected: 1 },
      upcoming: [{ role: 'Engineer', company: 'Acme', day: '2026-12-24', note: 'Panel' }],
      nudges: [{ role: 'Writer', company: 'Acme', days: 51, closeIt: true }],
    });
  });
});

describe('diagramSummary', () => {
  it('lists tables, columns and references, or says the text is unreadable', () => {
    const dbml = 'Table users {\n  id int [pk]\n}\nTable posts {\n  id int [pk]\n  user_id int [ref: > users.id]\n}';
    expect(diagramSummary(dbml)).toEqual({
      tables: [
        { name: 'users', columns: ['id int pk'], references: [] },
        { name: 'posts', columns: ['id int pk', 'user_id int'], references: ['user_id → users.id'] },
      ],
    });
    expect(diagramSummary('Table {')).toEqual({ error: 'unreadable' });
  });
});

const run = (job: string, status: PipelineRun['status'], extra: Partial<PipelineRun> = {}): PipelineRun => ({
  id: job,
  job,
  number: 4,
  status,
  url: null,
  branch: 'main',
  commit: null,
  startedAt: '2026-12-22T09:00:00.000Z',
  updatedAt: '2026-12-22T09:05:00.000Z',
  finishedAt: null,
  finishReason: null,
  stages: [],
  ...extra,
});

describe('pipelinesSummary', () => {
  it('gives each job its newest run, its failed stage, and stale runs as stopped', () => {
    const failed = run('api', 'failed', {
      finishedAt: '2026-12-22T09:05:00.000Z',
      stages: [{ name: 'Test', position: 1, status: 'failed', message: null, error: 'boom', startedAt: '2026-12-22T09:01:00.000Z', finishedAt: '2026-12-22T09:05:00.000Z' }],
    });
    const view = { jobs: [{ job: 'api', latest: failed, expected: [] }, { job: 'web', latest: run('web', 'running'), expected: [] }], recent: [] };
    expect(pipelinesSummary(view, new Date('2026-12-22T10:00:00.000Z'))).toEqual({
      jobs: [
        { job: 'api', status: 'failed', failedStage: 'Test', finished: '2026-12-22T09:05:00.000Z' },
        { job: 'web', status: 'stopped', failedStage: null, finished: null },
      ],
    });
  });
});

const site = (name: string, extra: Partial<MonitorRow>): MonitorRow => ({
  id: name,
  name,
  url: `https://${name}`,
  kind: 'web',
  paused: false,
  status: 'up',
  lastCheckedAt: null,
  lastResponseMs: null,
  lastError: null,
  downSince: null,
  bars: [],
  uptime24h: 1,
  ...extra,
});

describe('uptimeSummary', () => {
  it('gives each site its status and down reason', () => {
    const view = { monitors: [site('a.com', {}), site('b.com', { status: 'down', lastError: '502 Bad Gateway', uptime24h: 0.9 }), site('c.com', { paused: true, status: null })], uptime24h: 0.95, incidents7d: 2, lastCheckedAt: null };
    expect(uptimeSummary(view)).toEqual({
      sites: [
        { name: 'a.com', status: 'up', uptime24h: 1, reason: null },
        { name: 'b.com', status: 'down', uptime24h: 0.9, reason: '502 Bad Gateway' },
        { name: 'c.com', status: 'paused', uptime24h: 1, reason: null },
      ],
      incidents7d: 2,
    });
  });
});

describe('focusSummary', () => {
  it('counts today and minutes per day for the week', () => {
    const session = (id: string, day: string, minutes: number) => ({ id, day, startedAt: `${day}T09:00:00.000Z`, minutes, taskId: null, taskTitle: null });
    const view = { settings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 }, sessions: [session('a', TODAY, 25), session('b', TODAY, 25), session('c', '2026-12-20', 50)] };
    const summary = focusSummary(view, TODAY);
    expect(summary.today).toEqual({ sessions: 2, minutes: 50 });
    expect(summary.days).toHaveLength(7);
    expect(summary.days.at(-1)).toEqual({ day: TODAY, minutes: 50 });
    expect(summary.days.at(-3)).toEqual({ day: '2026-12-20', minutes: 50 });
  });
});

const finding = (title: string, severity: FindingRow['severity'], status: FindingRow['status']) => ({ id: title, title, target: null, severity, status, cvss: null }) as FindingRow;

describe('securitySummary', () => {
  it('counts open findings and lists the worst open ones', () => {
    const summary = securitySummary([finding('XSS', 'high', 'open'), finding('Old', 'critical', 'fixed'), finding('Banner', 'low', 'triaged')]);
    expect(summary.open.open).toBe(2);
    expect(summary.worst).toEqual([
      { title: 'XSS', severity: 'high', target: null, status: 'open' },
      { title: 'Banner', severity: 'low', target: null, status: 'triaged' },
    ]);
  });
});

describe('pageText', () => {
  it('reads a document and a skill as plain text', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'there' }] }] };
    expect(pageText(doc)).toEqual({ text: 'Hello there', cut: false });
    expect(pageText({ type: 'skill', description: 'Deploys', body: 'Run it.' })).toEqual({ text: 'Deploys\n\nRun it.', cut: false });
  });

  it('cuts long text and says so', () => {
    expect(pageText({ type: 'doc', content: [{ type: 'text', text: 'x'.repeat(20) }] }, 10)).toEqual({ text: 'x'.repeat(10), cut: true });
  });
});
