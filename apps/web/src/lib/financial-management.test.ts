import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
import { db, loadSettings } from './db';
import { buildSnapshot } from './snapshot';
import {
  acceptReview, addGoal, addToGoal, addTransaction, completeOnboarding,
  deleteTransaction, restoreTransaction, setBudget, subtractFromGoal, updateProfile,
} from './store';

vi.mock('./sync', () => ({ requestSync: vi.fn() }));

const now = new Date(2026, 10, 27, 12);

async function readSnapshot() {
  return buildSnapshot({
    now,
    settings: await loadSettings(),
    transactions: await db.transactions.toArray(),
    budgets: await db.budgets.toArray(),
    goals: await db.goals.toArray(),
  });
}

afterEach(async () => {
  await db.delete();
});

it('keeps the cycle, review queue and monthly forecast consistent across offline edits and reopening', async () => {
  await completeOnboarding({ name: 'Initial profile', allowancePaise: 420_000, cycleStartDay: 20 });
  await setBudget(null, 300_000);
  await setBudget(null, 50_000, 'WEEKLY');
  await setBudget('mess', 30_000);

  const confirmed = await addTransaction({
    type: 'EXPENSE', amountPaise: 2_500, categoryId: 'mess', accountId: 'cash',
    occurredAt: new Date(2026, 10, 20, 16), note: '',
  });
  const pending = await addTransaction({
    type: 'EXPENSE', amountPaise: 1_200, categoryId: 'mess', accountId: 'cash',
    occurredAt: new Date(2026, 10, 27, 8), note: '',
  });
  await db.transactions.update(pending, { needsReview: true });
  const before = await readSnapshot();
  expect(before.spentPaise).toBe(2_500);
  expect(before.review.map((row) => row.id)).toEqual([pending]);

  const goal = await addGoal('Bicycle', 80_000, null);
  await addToGoal(goal, 20_000);
  await subtractFromGoal(goal, 5_000);
  await updateProfile({ name: 'Offline profile' });

  const edited = await readSnapshot();
  expect(edited).toMatchObject({
    name: 'Offline profile',
    allowancePaise: 420_000,
    budgetPaise: before.budgetPaise,
    spentPaise: before.spentPaise,
    safeToSpendPaise: before.safeToSpendPaise,
    runway: before.runway,
  });

  await acceptReview(pending, 'mess');
  await deleteTransaction(confirmed);
  await restoreTransaction(confirmed);
  db.close();
  await db.open();

  const reopened = await readSnapshot();
  expect(reopened).toMatchObject({
    name: 'Offline profile',
    cycle: { start: new Date(2026, 10, 20) },
    budgetPaise: 300_000,
    spentPaise: 3_700,
    leftPaise: 296_300,
    review: [],
    budgets: [{ categoryId: 'mess', spentPaise: 3_700 }],
    goals: [{ name: 'Bicycle', savedPaise: 15_000 }],
  });
  expect(reopened.weekly.map((week) => week.paise)).toEqual([2_500, 1_200]);
  expect(reopened.transactions.map(({ synced }) => synced)).toEqual([false, false]);
  expect(await db.budgets.toArray()).toContainEqual(expect.objectContaining({ period: 'WEEKLY', limitPaise: 50_000 }));
});

it('upgrades a pre-sync wallet without losing its allowance, monthly budget, savings or review state', async () => {
  const legacy = new Dexie(db.name);
  legacy.version(2).stores({
    transactions: 'id, occurredAt, synced, needsReview', budgets: 'id', goals: 'id', meta: 'key',
  });
  try {
    const expense = {
      type: 'EXPENSE', accountId: 'cash', source: 'MANUAL', categoryId: 'mess',
      occurredAt: new Date(2026, 10, 23, 10).toISOString(), note: '', merchant: null,
    };
    await legacy.table('transactions').bulkAdd([
      { ...expense, id: 'confirmed', amountPaise: 3_000 },
      { ...expense, id: 'pending', amountPaise: 2_400, needsReview: true },
    ]);
    await legacy.table('budgets').add({ id: 'monthly', categoryId: null, limitPaise: 250_000 });
    await legacy.table('goals').add({ id: 'goal', name: 'Bicycle', savedPaise: 10_000, targetPaise: 80_000, deadline: null });
    await legacy.table('meta').add({
      key: 'settings', value: { onboarded: true, name: 'Older profile', allowancePaise: 400_000, cycleStartDay: 20 },
    });
  } finally {
    legacy.close();
  }

  await db.open();
  expect(db.verno).toBe(3);
  expect(await readSnapshot()).toMatchObject({
    name: 'Older profile',
    cycle: { start: new Date(2026, 10, 20) },
    budgetPaise: 250_000,
    spentPaise: 3_000,
    review: [{ id: 'pending', synced: false, version: 0 }],
    goals: [{ id: 'goal', savedPaise: 10_000, synced: false, version: 0 }],
    transactions: [{ id: 'confirmed', synced: false, version: 0 }],
  });
  expect(await db.budgets.get('monthly')).toMatchObject({
    categoryId: null, limitPaise: 250_000, synced: false, version: 0,
  });
});
