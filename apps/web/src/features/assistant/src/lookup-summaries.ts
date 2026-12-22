import type { JSONContent } from '@tiptap/react';
import { baseEntries, currencyOf, totalInBase } from '@/features/budget/src/budget-currency';
import { accountBalances, monthTotals, spendingByCategory, upcomingEntries } from '@/features/budget/src/budget-math';
import type { Budget } from '@/features/budget/src/budget-types';
import { goalProgress } from '@/features/budget/src/planning-math';
import { parseDiagram } from '@/features/diagram/src/dbml-model';
import type { Column } from '@/features/diagram/src/diagram-types';
import type { Day, Fitness } from '@/features/fitness/src/fitness-types';
import { dayTotals } from '@/features/fitness/src/food-math';
import { targetsFor } from '@/features/fitness/src/targets-math';
import { setsDone } from '@/features/fitness/src/workout-math';
import { lastWeek, minutesByDay } from '@/features/focus/src/focus-math';
import type { FocusView } from '@/features/focus/src/focus-types';
import { bookedStep, countByStatus, nudgeFor } from '@/features/jobs/src/jobs-math';
import type { Jobs } from '@/features/jobs/src/jobs-types';
import { shownStatus } from '@/features/pipelines/src/pipeline-math';
import type { PipelinesView } from '@/features/pipelines/src/pipelines-types';
import { isOpen, riskOverview, sortFindings } from '@/features/security/src/security-math';
import type { FindingRow } from '@/features/security/src/security-types';
import type { Task } from '@/features/tasks/src/task-types';
import type { UptimeView } from '@/features/uptime/src/uptime-types';
import { plainText } from '@/shared/utils/plain-text';

// Small JSON views of each tool for the assistant: what a question needs, built with the tools' own math, never
// raw rows by the hundred. Money stays in whole cents.

const TOP = 5;
const grams = (mg: number) => Math.round(mg / 1000);

// Tasks arrive with `day` already set to the day they show on (the API applies carry-over).
export function tasksSummary(tasks: Task[], from: string, to: string, today: string) {
  const days = new Map<string, ReturnType<typeof taskLine>[]>();
  for (const task of tasks) {
    if (task.day < from || task.day > to) continue;
    days.set(task.day, [...(days.get(task.day) ?? []), taskLine(task, today)]);
  }
  return { days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, dayTasks]) => ({ day, tasks: dayTasks })) };
}

function taskLine(task: Task, today: string) {
  return {
    title: task.title,
    status: task.status,
    highPriority: task.highPriority,
    finished: task.finished,
    due: task.dueDay,
    overdue: !task.finished && task.dueDay !== null && task.dueDay < today,
    subtasks: task.subtasks.length,
  };
}

export function budgetSummary(budget: Budget, month: string, today: string) {
  const balances = accountBalances(budget, today);
  const entries = baseEntries(budget);
  const totals = monthTotals(entries, month, today);
  const categoryName = (id: string | null) => budget.categories.find((category) => category.id === id)?.name ?? 'Uncategorised';
  return {
    currency: budget.currency,
    accounts: budget.accounts.map(({ id, name }) => ({ name, balance: balances.get(id) ?? 0, currency: currencyOf(budget, id) })),
    totalBalance: totalInBase(budget, balances),
    month: { income: totals.income, spending: totals.expense, net: totals.income - totals.expense },
    topCategories: [...spendingByCategory(entries, month, today)]
      .sort(([, a], [, b]) => b - a)
      .slice(0, TOP)
      .map(([id, spent]) => ({ name: categoryName(id), spent })),
    upcoming: upcomingEntries(entries, today)
      .slice(0, TOP)
      .map(({ day, note, kind, amount }) => ({ day, note, kind, amount })),
    goals: budget.goals.map((goal) => ({ name: goal.name, saved: goalProgress(budget, goal, today).saved, target: goal.target })),
  };
}

export function fitnessSummary(fitness: Fitness, days: Day, from: string, to: string, today: string) {
  const latestWeight = fitness.weights.filter(({ day }) => day <= to).at(-1)?.weightG ?? null;
  const target = targetsFor(fitness.profile, latestWeight, today);
  const shown = new Set([...days.logs.map(({ day }) => day), ...days.workouts.map(({ day }) => day), ...days.water.filter(({ glasses }) => glasses > 0).map(({ day }) => day), ...fitness.weights.map(({ day }) => day)]);
  return {
    targets: target && { kcal: target.kcal, proteinG: grams(target.proteinMg), carbsG: grams(target.carbsMg), fatG: grams(target.fatMg) },
    days: [...shown]
      .filter((day) => day >= from && day <= to)
      .sort()
      .map((day) => {
        const eaten = dayTotals(days.logs.filter((log) => log.day === day));
        const weight = fitness.weights.find((entry) => entry.day === day);
        return {
          day,
          eaten: { kcal: eaten.kcal, proteinG: grams(eaten.proteinMg), carbsG: grams(eaten.carbsMg), fatG: grams(eaten.fatMg) },
          workouts: days.workouts.filter((workout) => workout.day === day).map((workout) => ({ name: workout.name, setsDone: setsDone(workout).done, sets: setsDone(workout).total })),
          weightKg: weight ? weight.weightG / 1000 : null,
          water: days.water.find((entry) => entry.day === day)?.glasses ?? 0,
        };
      }),
  };
}

export function jobsSummary({ jobs }: Jobs, today: string) {
  return {
    byStatus: countByStatus(jobs),
    upcoming: jobs
      .flatMap((job) => {
        const step = bookedStep(job);
        return step && step.day >= today ? [{ role: job.role, company: job.company, day: step.day, note: step.note }] : [];
      })
      .sort((a, b) => a.day.localeCompare(b.day)),
    nudges: jobs.flatMap((job) => {
      const nudge = nudgeFor(job, today);
      return nudge ? [{ role: job.role, company: job.company, ...nudge }] : [];
    }),
  };
}

const columnLine = ({ name, type, pk, unique, notNull }: Column) => [name, type, pk && 'pk', unique && 'unique', notNull && 'not null'].filter(Boolean).join(' ');

export function diagramSummary(dbml: string) {
  const parsed = parseDiagram(dbml);
  if (!parsed.ok) return { error: 'unreadable' as const };
  const { tables, refs } = parsed.model;
  return {
    tables: tables.map((table) => ({
      name: table.name,
      columns: table.columns.map(columnLine),
      references: refs.filter(({ from }) => from.table === table.name).map(({ from, to }) => `${from.column} → ${to.table}.${to.column}`),
    })),
  };
}

export function pipelinesSummary(view: PipelinesView, now: Date) {
  return {
    jobs: view.jobs.map(({ job, latest }) => ({
      job,
      status: shownStatus(latest, now),
      failedStage: latest.stages.find(({ status }) => status === 'failed')?.name ?? null,
      finished: latest.finishedAt,
    })),
  };
}

export function uptimeSummary(view: UptimeView) {
  return {
    sites: view.monitors.map((site) => ({
      name: site.name,
      status: site.paused ? 'paused' : (site.status ?? 'not checked yet'),
      uptime24h: site.uptime24h,
      reason: site.status === 'down' ? site.lastError : null,
    })),
    incidents7d: view.incidents7d,
  };
}

export function focusSummary(view: FocusView, today: string) {
  const todays = view.sessions.filter(({ day }) => day === today);
  return {
    today: { sessions: todays.length, minutes: todays.reduce((sum, { minutes }) => sum + minutes, 0) },
    days: minutesByDay(view.sessions, lastWeek(today)),
  };
}

export function securitySummary(findings: FindingRow[]) {
  return {
    open: riskOverview(findings),
    worst: sortFindings(findings.filter(isOpen))
      .slice(0, TOP)
      .map(({ title, severity, target, status }) => ({ title, severity, target, status })),
  };
}

type SkillPageContent = { type: 'skill'; description: string; body: string };

export function pageText(content: JSONContent | SkillPageContent | null, max = 8000): { text: string; cut: boolean } {
  const text = !content ? '' : content.type === 'skill' ? `${(content as SkillPageContent).description}\n\n${(content as SkillPageContent).body}` : plainText(content as JSONContent);
  return text.length > max ? { text: text.slice(0, max), cut: true } : { text, cut: false };
}
