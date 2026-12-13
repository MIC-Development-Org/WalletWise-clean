import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, DEFAULT_SETTINGS, wipeLocal } from './db';
import { addDays, dayKey } from './format';
import { goalDeadlineError } from './goals';
import { buildSnapshot } from './snapshot';
import { addGoal, addToGoal, editGoal, removeGoal, setBudget, subtractFromGoal } from './store';

vi.mock('./sync', () => ({ requestSync: vi.fn() }));

beforeEach(async () => wipeLocal());

const currentGoals = async (now: Date) => buildSnapshot({
  now,
  settings: DEFAULT_SETTINGS,
  transactions: [],
  budgets: [],
  goals: await db.goals.toArray(),
}).goals;

describe('goal deadlines', () => {
  it('uses local dates and allows today, a future leap day, and an empty deadline', () => {
    const lateOnFeb28 = new Date(2028, 1, 28, 23, 50);
    expect(goalDeadlineError('2028-02-28', null, lateOnFeb28)).toBe('');
    expect(goalDeadlineError('2028-02-29', null, lateOnFeb28)).toBe('');
    expect(goalDeadlineError(null, '2028-02-27', lateOnFeb28)).toBe('');
    expect(goalDeadlineError('2028-02-28', null, new Date(2028, 1, 29))).toBe('Choose today or a future date');
  });

  it('allows an unchanged overdue deadline and rejects a new past or invalid date', () => {
    const now = new Date(2029, 2, 1);
    expect(goalDeadlineError('2029-02-27', '2029-02-27', now)).toBe('');
    expect(goalDeadlineError('2029-02-28', '2029-02-27', now)).toBe('Choose today or a future date');
    expect(goalDeadlineError('2029-02-29', null, now)).toBe('Enter a valid date');
    expect(goalDeadlineError('03/02/2029', null, now)).toBe('Enter a valid date');
  });
});

describe('offline goal edits', () => {
  it('renames and retargets an overdue goal while keeping saved paise and the original deadline after reload', async () => {
    const now = new Date();
    const overdue = dayKey(addDays(now, -2));
    const id = await addGoal('Headphones', 90_000, overdue);
    await addToGoal(id, 35_025);
    await db.goals.update(id, { version: 3, synced: true });

    expect(await editGoal(id, { name: '  Headphones and case  ', targetPaise: 100_000, deadline: overdue })).toBe(true);
    db.close();
    await db.open();

    expect(await db.goals.count()).toBe(1);
    expect(await db.goals.get(id)).toMatchObject({
      id, name: 'Headphones and case', targetPaise: 100_000, savedPaise: 35_025,
      deadline: overdue, version: 3, synced: false,
    });
    expect((await currentGoals(now))[0]).toMatchObject({ pct: 35.025, perDayPaise: 64_975 });
  });

  it('recalculates daily savings after rescheduling or clearing a deadline and lowering or raising a completed target', async () => {
    const now = new Date();
    const deadline = dayKey(addDays(now, 4));
    const id = await addGoal('Laptop', 90_000, null);
    await addToGoal(id, 60_001);

    await editGoal(id, { name: 'Laptop', targetPaise: 115_000, deadline });
    const [partial] = await currentGoals(now);
    expect(partial?.pct).toBeCloseTo((60_001 / 115_000) * 100);
    expect(partial?.perDayPaise).toBe(13_750);

    await editGoal(id, { name: 'Laptop', targetPaise: 60_000, deadline });
    expect((await currentGoals(now))[0]).toMatchObject({ savedPaise: 60_001, pct: 100, perDayPaise: 0 });

    await editGoal(id, { name: 'Laptop', targetPaise: 120_002, deadline });
    expect((await currentGoals(now))[0]).toMatchObject({ savedPaise: 60_001, pct: 50, perDayPaise: 15_001 });

    await editGoal(id, { name: 'Laptop', targetPaise: 120_002, deadline: null });
    expect((await currentGoals(now))[0]).toMatchObject({ savedPaise: 60_001, pct: 50, perDayPaise: null });
  });

  it('rejects invalid amounts, a blank name and newly selected past dates without writing', async () => {
    const id = await addGoal('Laptop', 90_000, null);
    const before = await db.goals.get(id);
    const valid = { name: 'New name', targetPaise: 50_000, deadline: null };
    for (const targetPaise of [0, -5, 200.5, 2_000_000_001]) {
      await expect(editGoal(id, { ...valid, targetPaise })).rejects.toThrow();
    }
    await expect(editGoal(id, { ...valid, name: '   ' })).rejects.toThrow();
    await expect(editGoal(id, { ...valid, deadline: dayKey(addDays(new Date(), -1)) })).rejects.toThrow('Choose today or a future date');
    expect(await db.goals.get(id)).toEqual(before);
  });

  it('does not dirty unchanged goals or restore a deleted goal', async () => {
    const id = await addGoal('Laptop', 90_000, null);
    await db.goals.update(id, { version: 3, synced: true });
    const before = await db.goals.get(id);
    expect(await editGoal(id, { name: 'Laptop', targetPaise: 90_000, deadline: null })).toBe(true);
    expect(await db.goals.get(id)).toEqual(before);

    await removeGoal(id);
    const deleted = await db.goals.get(id);
    expect(await editGoal(id, { name: 'New name', targetPaise: 50_000, deadline: null })).toBe(false);
    expect(await db.goals.get(id)).toEqual(deleted);
    expect(await editGoal('missing', { name: 'New name', targetPaise: 50_000, deadline: null })).toBe(false);
  });
});

describe('savings contribution adjustments', () => {
  it('persists a subtraction without changing the goal metadata or the wallet, and recalculates completion', async () => {
    const now = new Date(2026, 11, 6, 12);
    const deadline = dayKey(addDays(now, 4));
    const id = await addGoal('Laptop', 60_000, deadline);
    await addToGoal(id, 70_025);
    await db.goals.update(id, { version: 3, synced: true });
    await setBudget(null, 200_000);
    await db.transactions.add({
      id: 'expense', type: 'EXPENSE', categoryId: 'mess', amountPaise: 40_000, accountId: 'cash',
      occurredAt: now.toISOString(), note: '', merchant: null, source: 'MANUAL', synced: true,
    });
    const snapshot = async () => buildSnapshot({
      now,
      settings: DEFAULT_SETTINGS,
      transactions: await db.transactions.toArray(),
      budgets: await db.budgets.toArray(),
      goals: await db.goals.toArray(),
    });
    const before = await snapshot();
    expect(before.goals[0]).toMatchObject({ pct: 100, perDayPaise: 0 });

    expect(await subtractFromGoal(id, 20_025)).toBe('applied');
    db.close();
    await db.open();

    expect(await db.goals.get(id)).toMatchObject({
      id, name: 'Laptop', deadline, targetPaise: 60_000, savedPaise: 50_000, version: 3, synced: false,
    });
    const after = await snapshot();
    expect(after.goals[0]?.pct).toBeCloseTo(83.3333);
    expect(after.goals[0]?.perDayPaise).toBe(2_500);
    expect((await currentGoals(addDays(now, 5)))[0]?.perDayPaise).toBe(10_000);
    expect({ ...after, goals: before.goals }).toEqual(before);
  });

  it('rejects invalid and excessive operations without writing, and permits an exact subtraction to zero', async () => {
    const id = await addGoal('Laptop', 70_000, null);
    await addToGoal(id, 100);
    const before = await db.goals.get(id);
    for (const invalid of [0, -1, 1.5, NaN, Infinity, 2_000_000_001]) {
      expect(await subtractFromGoal(id, invalid)).toBe('invalid_amount');
      expect(await addToGoal(id, invalid)).toBe('invalid_amount');
    }
    expect(await subtractFromGoal(id, 101)).toBe('insufficient_savings');
    expect(await addToGoal(id, 2_000_000_000)).toBe('limit_exceeded');
    expect(await db.goals.get(id)).toEqual(before);

    expect(await subtractFromGoal(id, 100)).toBe('applied');
    expect((await currentGoals(new Date()))[0]).toMatchObject({ savedPaise: 0, pct: 0, perDayPaise: null });
    expect(await subtractFromGoal(id, 1)).toBe('insufficient_savings');
  });

  it('serializes simultaneous adjustments and a metadata edit at the same local goal', async () => {
    const id = await addGoal('Headphones', 1000, null);
    await addToGoal(id, 1000);
    const results = await Promise.all([
      subtractFromGoal(id, 800),
      subtractFromGoal(id, 800),
      addToGoal(id, 140),
      addToGoal(id, 5),
      editGoal(id, { name: 'New headphones', targetPaise: 1200, deadline: null }),
    ]);
    expect(results).toEqual(['applied', 'insufficient_savings', 'applied', 'applied', true]);
    expect(await db.goals.get(id)).toMatchObject({ name: 'New headphones', targetPaise: 1200, savedPaise: 345 });
  });

  it('keeps a removed goal deleted and cannot adjust a missing goal', async () => {
    const id = await addGoal('Laptop', 1000, null);
    await addToGoal(id, 500);
    await removeGoal(id);
    const deleted = await db.goals.get(id);

    expect(await addToGoal(id, 20)).toBe('unavailable');
    expect(await subtractFromGoal(id, 20)).toBe('unavailable');
    expect(await subtractFromGoal('missing', 20)).toBe('unavailable');
    expect(await db.goals.get(id)).toEqual(deleted);
  });
});
