import { cycleFor, goalPerDay, runwayDate, safeToSpend, type Cycle } from './cycle';
import type { LocalBudget, LocalGoal, LocalTransaction, Settings } from './db';
import { addDays, dayKey, startOfDay } from './format';

export interface CategorySlice {
  id: string;
  paise: number;
  /** 0-100, share of total spend this cycle. */
  pct: number;
}

export interface BudgetView {
  id: string;
  categoryId: string | null;
  limitPaise: number;
  spentPaise: number;
  /** Can exceed 100. */
  pct: number;
}

export interface GoalView extends LocalGoal {
  pct: number;
  perDayPaise: number | null;
}

export interface CycleComparison {
  days: number;
  currentPaise: number;
  previousPaise: number;
  hasPreviousHistory: boolean;
  changePct: number | null;
}

export interface Snapshot {
  now: Date;
  name: string;
  photo: string | null;
  allowancePaise: number;
  cycle: Cycle;
  budgetPaise: number;
  spentPaise: number;
  incomePaise: number;
  leftPaise: number;
  /** 0-100+, share of the budget used. */
  usedPct: number;
  safeToSpendPaise: number;
  runway: Date | null;
  comparison: CycleComparison;
  byCategory: CategorySlice[];
  daily: { key: string; date: Date; paise: number; isToday: boolean }[];
  weekly: { start: Date; lastDay: Date; paise: number; isCurrent: boolean }[];
  /** All live (not deleted, not awaiting review) transactions, newest first. */
  transactions: LocalTransaction[];
  review: LocalTransaction[];
  budgets: BudgetView[];
  goals: GoalView[];
}

export interface SnapshotInput {
  now: Date;
  settings: Settings;
  transactions: LocalTransaction[];
  budgets: LocalBudget[];
  goals: LocalGoal[];
}

const sum = (list: LocalTransaction[]) => list.reduce((s, t) => s + t.amountPaise, 0);

function inRange(t: LocalTransaction, from: Date, to: Date) {
  const at = new Date(t.occurredAt);
  return at >= from && at < to;
}

function compareCycles(cycle: Cycle, previous: Cycle, expenses: LocalTransaction[], counted: LocalTransaction[]): CycleComparison {
  const days = Math.min(cycle.daysElapsed - 1, previous.daysTotal);
  const currentEnd = addDays(cycle.start, days);
  const previousEnd = addDays(previous.start, days);
  const previousTransactions = counted.filter((t) => inRange(t, previous.start, previous.end));
  const currentPaise = sum(expenses.filter((t) => inRange(t, cycle.start, currentEnd)));
  const previousPaise = sum(previousTransactions.filter((t) => t.type === 'EXPENSE' && inRange(t, previous.start, previousEnd)));

  return {
    days,
    currentPaise,
    previousPaise,
    hasPreviousHistory: previousTransactions.length > 0,
    changePct: previousPaise > 0 ? ((currentPaise - previousPaise) / previousPaise) * 100 : null,
  };
}

export function buildSnapshot({ now, settings, transactions, budgets, goals }: SnapshotInput): Snapshot {
  const cycle = cycleFor(now, settings.cycleStartDay);
  const previous = cycleFor(addDays(cycle.start, -1), settings.cycleStartDay);
  const live = transactions.filter((t) => !t.deletedAt);
  budgets = budgets.filter((b) => !b.deletedAt);
  goals = goals.filter((g) => !g.deletedAt);
  const review = live.filter((t) => t.needsReview);
  // Uncertain captures never count toward totals until the user accepts them.
  const counted = live
    .filter((t) => !t.needsReview)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  const cycleTx = counted.filter((t) => {
    const at = new Date(t.occurredAt);
    return at >= cycle.start && at <= now;
  });
  const expenses = cycleTx.filter((t) => t.type === 'EXPENSE');
  const spentPaise = sum(expenses);
  const incomePaise = sum(cycleTx.filter((t) => t.type === 'INCOME'));
  const comparison = compareCycles(cycle, previous, expenses, counted);

  const overall = budgets.find((b) => b.categoryId === null);
  const budgetPaise = overall?.limitPaise ?? settings.allowancePaise;
  const leftPaise = budgetPaise - spentPaise;

  const byCat = new Map<string, number>();
  for (const t of expenses) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + t.amountPaise);
  const byCategory: CategorySlice[] = [...byCat]
    .map(([id, paise]) => ({ id, paise, pct: spentPaise ? (paise / spentPaise) * 100 : 0 }))
    .sort((a, b) => b.paise - a.paise);

  const perDay = new Map<string, number>();
  for (const t of expenses) {
    const k = dayKey(new Date(t.occurredAt));
    perDay.set(k, (perDay.get(k) ?? 0) + t.amountPaise);
  }
  const today = startOfDay(now);
  const todayKey = dayKey(today);
  const daily = Array.from({ length: cycle.daysElapsed }, (_, i) => {
    const date = addDays(cycle.start, i);
    const key = dayKey(date);
    return { key, date, paise: perDay.get(key) ?? 0, isToday: key === todayKey };
  });

  // Group only started weeks. Zero-spending elapsed days still contribute a bucket.
  const weekly = Array.from({ length: Math.ceil(daily.length / 7) }, (_, index) => {
    const first = index * 7;
    const days = daily.slice(first, first + 7);
    return {
      start: days[0]!.date,
      lastDay: addDays(cycle.start, Math.min(first + 7, cycle.daysTotal) - 1),
      paise: days.reduce((total, day) => total + day.paise, 0),
      isCurrent: days.some((day) => day.isToday),
    };
  });

  const budgetViews: BudgetView[] = budgets
    .filter((b) => b.categoryId !== null)
    .map((b) => {
      const spent = sum(expenses.filter((t) => t.categoryId === b.categoryId));
      return { ...b, spentPaise: spent, pct: b.limitPaise ? (spent / b.limitPaise) * 100 : 0 };
    })
    .sort((a, b) => b.pct - a.pct);

  const goalViews: GoalView[] = goals.map((g) => ({
    ...g,
    pct: g.targetPaise ? Math.min(100, (g.savedPaise / g.targetPaise) * 100) : 0,
    perDayPaise: goalPerDay(g.targetPaise, g.savedPaise, g.deadline ? new Date(`${g.deadline}T00:00:00`) : null, now),
  }));

  return {
    now,
    name: settings.name,
    photo: settings.photo ?? null,
    allowancePaise: settings.allowancePaise,
    cycle,
    budgetPaise,
    spentPaise,
    incomePaise,
    leftPaise,
    usedPct: budgetPaise ? (spentPaise / budgetPaise) * 100 : 0,
    safeToSpendPaise: safeToSpend(budgetPaise, spentPaise, cycle.daysLeft),
    runway: runwayDate(budgetPaise, spentPaise, cycle.daysElapsed, now),
    comparison,
    byCategory,
    daily,
    weekly,
    transactions: counted,
    review,
    budgets: budgetViews,
    goals: goalViews,
  };
}
