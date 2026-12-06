import { budgetPeriodOf, effectiveBudgets } from './budgets';
import { allowanceWeeks, cycleFor, goalPerDay, runwayDate, safeToSpend, type Cycle } from './cycle';
import type { LocalBudget, LocalGoal, LocalTransaction, Settings } from './db';
import { addDays, dayKey, startOfDay } from './format';

export interface CategorySlice {
  id: string;
  paise: number;
  /** 0-100, share of total spend this cycle. */
  pct: number;
}

interface SpendingDay {
  key: string;
  date: Date;
  paise: number;
  isToday: boolean;
}

interface DayAverage {
  days: number;
  averagePaise: number;
}

export const MIN_COMPLETED_DAYS_FOR_COMPARISON = 7;

export interface CycleSpendingInsights {
  highestDays: SpendingDay[];
  highestCategories: CategorySlice[];
  completedDays: number;
  averageDailyPaise: number | null;
  dayTypeAverages: { weekday: DayAverage; weekend: DayAverage } | null;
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
  daily: SpendingDay[];
  insights: CycleSpendingInsights;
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

function buildSpendingInsights(daily: SpendingDay[], byCategory: CategorySlice[]): CycleSpendingInsights {
  const weekday = { days: 0, paise: 0 };
  const weekend = { days: 0, paise: 0 };
  let highestPaise = 0;

  for (const day of daily) {
    highestPaise = Math.max(highestPaise, day.paise);
    if (day.isToday) continue;
    const dayOfWeek = day.date.getDay();
    const bucket = dayOfWeek === 0 || dayOfWeek === 6 ? weekend : weekday;
    bucket.days += 1;
    bucket.paise += day.paise;
  }

  const completedDays = weekday.days + weekend.days;
  const completedPaise = weekday.paise + weekend.paise;
  const highestCategoryPaise = byCategory[0]?.paise ?? 0;
  const dayTypeAverages =
    completedDays >= MIN_COMPLETED_DAYS_FOR_COMPARISON && completedPaise > 0
      ? {
          weekday: { days: weekday.days, averagePaise: Math.round(weekday.paise / weekday.days) },
          weekend: { days: weekend.days, averagePaise: Math.round(weekend.paise / weekend.days) },
        }
      : null;

  return {
    highestDays: highestPaise > 0 ? daily.filter((day) => day.paise === highestPaise) : [],
    highestCategories: highestCategoryPaise > 0 ? byCategory.filter((item) => item.paise === highestCategoryPaise) : [],
    completedDays,
    averageDailyPaise: completedDays > 0 ? Math.round(completedPaise / completedDays) : null,
    dayTypeAverages,
  };
}

export function buildSnapshot({ now, settings, transactions, budgets, goals }: SnapshotInput): Snapshot {
  const cycle = cycleFor(now, settings.cycleStartDay);
  const previous = cycleFor(addDays(cycle.start, -1), settings.cycleStartDay);
  const live = transactions.filter((t) => !t.deletedAt);
  const monthlyBudgets = effectiveBudgets(budgets).filter((budget) => budgetPeriodOf(budget) === 'MONTHLY');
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

  const overall = monthlyBudgets.find((b) => b.categoryId === null);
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
  const weekly = allowanceWeeks(cycle)
    .filter((week) => week.startOffset < daily.length)
    .map(({ start, startOffset, endOffset }) => {
      const days = daily.slice(startOffset, endOffset);
      return {
        start,
        lastDay: addDays(cycle.start, endOffset - 1),
        paise: days.reduce((total, day) => total + day.paise, 0),
        isCurrent: days.some((day) => day.isToday),
      };
    });

  const budgetViews: BudgetView[] = monthlyBudgets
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
    insights: buildSpendingInsights(daily, byCategory),
    weekly,
    transactions: counted,
    review,
    budgets: budgetViews,
    goals: goalViews,
  };
}
