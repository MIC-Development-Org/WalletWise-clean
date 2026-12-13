import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectiveBudgets } from './budgets';
import { db, DEFAULT_SETTINGS, wipeLocal, type LocalBudget } from './db';
import { buildSnapshot } from './snapshot';
import { loadSample, removeBudget, setBudget } from './store';

vi.mock('./sync', () => ({ requestSync: vi.fn() }));

beforeEach(async () => wipeLocal());

describe('local budget periods', () => {
  it('assigns increasing markers across same-millisecond updates and a deletion', async () => {
    await setBudget('mess', 10_000);
    const [first] = await db.budgets.toArray();
    const base = '2026-11-15T08:00:00.000Z';
    await db.budgets.update(first!.id, { modifiedAt: base });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(base));
    try {
      await setBudget('mess', 11_000);
      const edit = await db.budgets.get(first!.id);
      await setBudget('mess', 12_000);
      const second = await db.budgets.get(first!.id);
      await removeBudget(first!.id);
      const deleted = await db.budgets.get(first!.id);
      expect(Date.parse(edit!.modifiedAt!)).toBeGreaterThan(Date.parse(base));
      expect(Date.parse(second!.modifiedAt!)).toBeGreaterThan(Date.parse(edit!.modifiedAt!));
      expect(Date.parse(deleted!.modifiedAt!)).toBeGreaterThan(Date.parse(second!.modifiedAt!));
      expect(deleted).toMatchObject({ deletedAt: expect.any(String), synced: false, limitPaise: 12_000 });
    } finally { clock.mockRestore(); }
  });
  it('opens an existing version 3 database without changing legacy rows', async () => {
    await db.delete();
    const legacy = new Dexie(db.name);
    legacy.version(3).stores({ transactions: 'id, occurredAt', budgets: 'id', goals: 'id', meta: 'key' });
    const row: LocalBudget = {
      id: 'legacy', categoryId: 'mess', limitPaise: 15_000, synced: false, version: 4,
      modifiedAt: '2026-11-15T08:00:00.000Z', deletedAt: '2026-11-15T09:00:00.000Z',
    };
    try {
      await legacy.table('budgets').add(row);
    } finally {
      legacy.close();
    }

    await db.open();
    expect(db.verno).toBe(3);
    expect(await db.budgets.get(row.id)).toEqual(row);
  });

  it('creates, edits and removes budgets offline without mixing their periods', async () => {
    await db.budgets.add({ id: 'legacy', categoryId: 'mess', limitPaise: 100_000, synced: true, version: 4 });
    await setBudget('mess', 25_000, 'WEEKLY');
    await setBudget('mess', 90_000);
    await setBudget('mess', 27_000, 'WEEKLY');
    await setBudget(null, 150_000);
    await setBudget(null, 30_000, 'WEEKLY');

    db.close();
    await db.open();
    const rows = await db.budgets.toArray();
    expect(rows).toHaveLength(4);
    const week = rows.find((row) => row.period === 'WEEKLY' && row.categoryId === 'mess')!;
    expect(week).toMatchObject({ limitPaise: 27_000, synced: false });
    expect(await db.budgets.get('legacy')).toMatchObject({ limitPaise: 90_000, synced: false, version: 4 });
    expect(await db.budgets.get('legacy')).not.toHaveProperty('period');

    await removeBudget(week.id);
    expect(await db.budgets.get(week.id)).toMatchObject({ period: 'WEEKLY', deletedAt: expect.any(String), synced: false });
    expect((await db.budgets.get('legacy'))?.deletedAt).toBeUndefined();
  });

  it('serializes competing saves and creates one row per period and scope', async () => {
    await Promise.all([
      setBudget('mess', 20_000, 'WEEKLY'),
      setBudget('mess', 21_000, 'WEEKLY'),
      setBudget('mess', 95_000),
    ]);
    const rows = await db.budgets.toArray();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.period).sort()).toEqual(['MONTHLY', 'WEEKLY']);
  });

  it('uses a stable effective row and keeps old duplicates intact when editing', async () => {
    const older = { id: 'a', categoryId: 'mess', limitPaise: 100_000, synced: true };
    const duplicate = { ...older, id: 'z', limitPaise: 200_000 };
    const weekly: LocalBudget = { ...older, id: 'weekly', period: 'WEEKLY' };
    await db.budgets.bulkAdd([duplicate, weekly, older]);

    expect(effectiveBudgets([duplicate, weekly, older]).map((row) => row.id).sort()).toEqual(['a', 'weekly']);
    await setBudget('mess', 75_000);
    expect(await db.budgets.count()).toBe(3);
    expect(await db.budgets.get('a')).toMatchObject({ limitPaise: 75_000, synced: false });
    expect(await db.budgets.get('z')).toEqual(duplicate);
    expect(await db.budgets.get('weekly')).toEqual(weekly);
  });

  it('keeps weekly and unresolved scopes when loading the existing monthly demo budgets', async () => {
    const weekly: LocalBudget = { id: 'weekly', categoryId: 'mess', period: 'WEEKLY', limitPaise: 25_000, synced: true };
    const unresolved = { id: 'unknown', categoryId: 'canteen', limitPaise: 20_000, version: 1, synced: true };
    await db.budgets.bulkAdd([weekly, unresolved]);

    await loadSample();

    expect(await db.budgets.get(weekly.id)).toEqual(weekly);
    expect(await db.budgets.get(unresolved.id)).toEqual(unresolved);
    expect((await db.budgets.toArray()).filter((row) => row.categoryId === 'canteen')).toEqual([unresolved]);
  });
});

describe('monthly budget forecasts', () => {
  it('uses monthly limits exclusively for the existing dashboard and falls back to the allowance', () => {
    const input = {
      now: new Date(2026, 11, 11, 12),
      settings: { ...DEFAULT_SETTINGS, allowancePaise: 50_000 },
      transactions: [{ id: 'expense', type: 'EXPENSE', categoryId: 'mess', amountPaise: 21_000,
        occurredAt: new Date(2026, 11, 8).toISOString(), accountId: 'cash', note: '', merchant: null, source: 'MANUAL', synced: false }] as const,
      goals: [],
    };
    const week: LocalBudget = { id: 'a-week', categoryId: null, period: 'WEEKLY', limitPaise: 24_000, synced: false };
    const month: LocalBudget = { id: 'month', categoryId: null, limitPaise: 100_000, synced: false };
    const duplicate: LocalBudget = { ...month, id: 'z-month', limitPaise: 150_000 };
    const category: LocalBudget = { ...month, id: 'category', categoryId: 'mess', period: 'MONTHLY' };
    const unresolved: LocalBudget = { ...month, id: 'a-unresolved', version: 4, limitPaise: 24_000 };
    const forecasts = buildSnapshot({
      ...input,
      transactions: [...input.transactions],
      budgets: [week, duplicate, month, category, unresolved, { ...week, id: 'week-category', categoryId: 'mess' }],
    });

    expect(forecasts).toMatchObject({
      budgetPaise: 100_000, leftPaise: 79_000, safeToSpendPaise: 3761, runway: new Date(2027, 0, 21),
      budgets: [expect.objectContaining({ id: 'category', spentPaise: 21_000 })],
    });
    expect(buildSnapshot({ ...input, transactions: [...input.transactions], budgets: [week] })).toMatchObject({
      budgetPaise: 50_000, safeToSpendPaise: 1380,
    });
  });
});
