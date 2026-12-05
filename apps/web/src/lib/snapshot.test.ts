import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type LocalTransaction } from './db';
import { dayKey } from './format';
import { buildSnapshot } from './snapshot';

function transaction(id: string, date: Date, amountPaise: number, fields: Partial<LocalTransaction> = {}): LocalTransaction {
  return {
    id,
    type: 'EXPENSE',
    amountPaise,
    accountId: 'cash',
    categoryId: 'canteen',
    occurredAt: date.toISOString(),
    note: '',
    merchant: null,
    source: 'MANUAL',
    synced: false,
    ...fields,
  };
}

const settings = { ...DEFAULT_SETTINGS, onboarded: true, allowancePaise: 100_000 };

describe('dashboard spending', () => {
  it('groups from the allowance date, keeps an elapsed zero-spending week, and omits future weeks', () => {
    const snapshot = buildSnapshot({
      now: new Date(2026, 11, 10, 12),
      settings: { ...settings, cycleStartDay: 25 },
      transactions: [
        transaction('before cycle', new Date(2026, 10, 24, 23, 59, 59, 999), 500),
        transaction('cycle start', new Date(2026, 10, 25), 550),
        transaction('end of week', new Date(2026, 11, 1, 23, 59, 59, 999), 125),
        transaction('third week', new Date(2026, 11, 9), 320),
      ],
      budgets: [],
      goals: [],
    });

    expect(snapshot.weekly.map((week) => ({
      start: dayKey(week.start),
      lastDay: dayKey(week.lastDay),
      paise: week.paise,
      isCurrent: week.isCurrent,
    }))).toEqual([
      { start: '2026-11-25', lastDay: '2026-12-01', paise: 675, isCurrent: false },
      { start: '2026-12-02', lastDay: '2026-12-08', paise: 0, isCurrent: false },
      { start: '2026-12-09', lastDay: '2026-12-15', paise: 320, isCurrent: true },
    ]);
    expect(snapshot.daily).toHaveLength(16);
    expect(snapshot.spentPaise).toBe(995);
  });

  it('clips the last week to a short year-crossing cycle even when the next day starts a new cycle', () => {
    const snapshot = buildSnapshot({
      now: new Date(2027, 0, 24, 23, 59, 59, 999),
      settings: { ...settings, cycleStartDay: 25 },
      transactions: [
        transaction('last day', new Date(2027, 0, 24, 23, 59, 59, 999), 123),
        transaction('next cycle', new Date(2027, 0, 25), 456),
      ],
      budgets: [],
      goals: [],
    });

    expect(snapshot.weekly).toHaveLength(5);
    expect(snapshot.weekly.at(-1)).toEqual({
      start: new Date(2027, 0, 22),
      lastDay: new Date(2027, 0, 24),
      paise: 123,
      isCurrent: true,
    });
    expect(snapshot.daily[0]?.key).toBe('2026-12-25');
    expect(snapshot.spentPaise).toBe(123);
  });

  it('uses one as-of instant for spending, income, categories, budgets and both charts', () => {
    const now = new Date(2026, 11, 5, 12, 30);
    const snapshot = buildSnapshot({
      now,
      settings,
      transactions: [
        transaction('offline', new Date(2026, 11, 5), 2001),
        transaction('exactly now', now, 166),
        transaction('after now', new Date(now.getTime() + 1), 2000),
        transaction('later day', new Date(2026, 11, 6), 4000),
        transaction('awaiting review', now, 3000, { needsReview: true }),
        transaction('rejected by user', now, 4000, { deletedAt: now.toISOString() }),
        transaction('income', now, 200, { type: 'INCOME' }),
        transaction('future income', new Date(2026, 11, 6), 1000, { type: 'INCOME' }),
      ],
      budgets: [{ id: 'b1', categoryId: 'canteen', limitPaise: 8000, synced: false }],
      goals: [],
    });

    expect(snapshot.spentPaise).toBe(2167);
    expect(snapshot.leftPaise).toBe(97_833);
    expect(snapshot.incomePaise).toBe(200);
    expect(snapshot.byCategory).toEqual([{ id: 'canteen', paise: 2167, pct: 100 }]);
    expect(snapshot.budgets[0]?.spentPaise).toBe(2167);
    expect(snapshot.daily.at(-1)?.paise).toBe(2167);
    expect(snapshot.weekly[0]?.paise).toBe(2167);
    expect(snapshot.review.map((entry) => entry.id)).toEqual(['awaiting review']);
    expect(snapshot.transactions.some((entry) => entry.id === 'later day')).toBe(true);
  });

  it('preserves empty elapsed days and weeks across the March daylight saving transition', () => {
    const snapshot = buildSnapshot({
      now: new Date(2026, 2, 9, 9),
      settings: { ...settings, cycleStartDay: 2 },
      transactions: [
        transaction('before midnight', new Date(2026, 2, 8, 23, 59, 59, 999), 15),
        transaction('at midnight', new Date(2026, 2, 9), 30),
      ],
      budgets: [],
      goals: [],
    });

    expect(snapshot.daily).toHaveLength(8);
    expect(snapshot.daily.slice(6).map(({ key, paise }) => ({ key, paise }))).toEqual([
      { key: '2026-03-08', paise: 15 },
      { key: '2026-03-09', paise: 30 },
    ]);
    expect(snapshot.weekly.map((week) => week.paise)).toEqual([15, 30]);
  });
});

describe('matched previous-cycle comparison', () => {
  it('compares only matching completed days and records the signed calculation', () => {
    const snapshot = buildSnapshot({
      now: new Date(2026, 11, 4, 16),
      settings,
      transactions: [
        transaction('current in range', new Date(2026, 11, 3, 23, 59, 59, 999), 1801),
        transaction('today', new Date(2026, 11, 4), 1250),
        transaction('previous in range', new Date(2026, 10, 3, 23, 59, 59, 999), 2400),
        transaction('previous boundary', new Date(2026, 10, 4), 8600),
        transaction('previous review', new Date(2026, 10, 3), 999, { needsReview: true }),
      ],
      budgets: [],
      goals: [],
    });

    expect(snapshot.comparison).toMatchObject({ days: 3, currentPaise: 1801, previousPaise: 2400, hasPreviousHistory: true });
    expect(snapshot.comparison.changePct).toBeCloseTo(-24.958333);
    expect(snapshot.spentPaise).toBe(3051);
  });

  it('uses the shorter previous cycle for both windows', () => {
    const snapshot = buildSnapshot({
      now: new Date(2026, 2, 31, 12),
      settings,
      transactions: [
        transaction('matched', new Date(2026, 2, 28), 500),
        transaction('unmatched', new Date(2026, 2, 29), 1234),
        transaction('previous end', new Date(2026, 1, 28, 23, 59), 500),
      ],
      budgets: [],
      goals: [],
    });

    expect(snapshot.comparison).toEqual({ days: 28, currentPaise: 500, previousPaise: 500, hasPreviousHistory: true, changePct: 0 });
  });

  it('handles a cutoff at the first day of an allowance cycle', () => {
    const snapshot = buildSnapshot({
      now: new Date(2026, 11, 25, 12),
      settings: { ...settings, cycleStartDay: 25 },
      transactions: [transaction('previous', new Date(2026, 11, 24), 400)],
      budgets: [],
      goals: [],
    });

    expect(snapshot.comparison).toEqual({ days: 0, currentPaise: 0, previousPaise: 0, hasPreviousHistory: true, changePct: null });
  });

  it('distinguishes no recorded history from zero recorded spending in the matched window', () => {
    const inputs = {
      now: new Date(2026, 11, 4),
      settings,
      budgets: [],
      goals: [],
    };
    const current = transaction('current', new Date(2026, 11, 2), 120);
    const missing = buildSnapshot({ ...inputs, transactions: [current] });
    const zero = buildSnapshot({
      ...inputs,
      transactions: [current, transaction('outside previous window', new Date(2026, 10, 4), 800)],
    });

    expect(missing.comparison).toMatchObject({ previousPaise: 0, hasPreviousHistory: false, changePct: null });
    expect(zero.comparison).toEqual({ days: 3, currentPaise: 120, previousPaise: 0, hasPreviousHistory: true, changePct: null });
  });
});
