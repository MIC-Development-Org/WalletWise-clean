import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, DEFAULT_SETTINGS, wipeLocal, type LocalTransaction } from './db';
import { reviewCategories, reviewCategory, suspectedDuplicate } from './review';
import { buildSnapshot } from './snapshot';
import { acceptReview, deleteTransaction, restoreTransaction } from './store';

vi.mock('./sync', () => ({ requestSync: vi.fn() }));

const now = new Date(2026, 11, 6, 12);
const row = (id: string, fields: Partial<LocalTransaction> = {}): LocalTransaction => ({
  id, type: 'EXPENSE', amountPaise: 7550, categoryId: 'other', accountId: 'upi',
  merchant: 'Campus Cafe', note: '', source: 'SMS', occurredAt: new Date(2026, 11, 6, 10).toISOString(),
  synced: false, ...fields,
});

beforeEach(async () => wipeLocal());

describe('Review categories', () => {
  it('keeps valid categories including Other and chooses a neutral fallback of the correct type', () => {
    expect(reviewCategories('INCOME').every((c) => c.isIncome)).toBe(true);
    expect(reviewCategories('EXPENSE').every((c) => !c.isIncome)).toBe(true);
    expect(reviewCategory('INCOME', 'stipend')).toBe('stipend');
    expect(reviewCategory('EXPENSE', 'other')).toBe('other');
    expect(reviewCategory('INCOME', 'canteen')).toBe('other-income');
    expect(reviewCategory('EXPENSE', 'allowance')).toBe('other');
  });

  it('retains corrected categories and both legitimate payments across reload and updates financial totals', async () => {
    const first = row('first', { categoryId: 'canteen' });
    const repeated = row('repeat', { needsReview: true, categoryId: 'allowance' });
    const income = row('income', { type: 'INCOME', needsReview: true, categoryId: 'canteen', amountPaise: 45000, syncError: 'unknown_category' });
    await db.transactions.bulkAdd([first, repeated, income]);
    const snapshot = async () => buildSnapshot({ now, settings: DEFAULT_SETTINGS, transactions: await db.transactions.toArray(), budgets: [], goals: [] });
    expect(await snapshot()).toMatchObject({ spentPaise: 7550, incomePaise: 0 });
    expect(suspectedDuplicate(repeated, [first])?.id).toBe(first.id);
    await acceptReview(repeated.id, 'canteen');
    await acceptReview(income.id, 'stipend');

    db.close();
    await db.open();
    expect(await db.transactions.get(income.id)).toMatchObject({ categoryId: 'stipend', needsReview: false, synced: false, syncError: null });
    expect(await db.transactions.get(repeated.id)).toMatchObject({ categoryId: 'canteen', needsReview: false, synced: false });
    const result = await snapshot();
    expect(result).toMatchObject({ spentPaise: 15100, incomePaise: 45000, review: [], byCategory: [{ id: 'canteen', paise: 15100 }] });
    expect(result.weekly.reduce((total, week) => total + week.paise, 0)).toBe(15100);
  });

  it('soft-deletes an explicitly rejected candidate, keeps its original, and restores it to Review on undo', async () => {
    const original = row('original');
    const capture = row('capture', { needsReview: true });
    await db.transactions.bulkAdd([original, capture]);
    await deleteTransaction(capture.id);
    expect(await acceptReview(capture.id, 'canteen')).toBe(0);
    expect(await db.transactions.get(capture.id)).toMatchObject({ needsReview: true, deletedAt: expect.any(String) });
    expect(await db.transactions.get(original.id)).toEqual(original);
    const snapshot = async () => buildSnapshot({ now, settings: DEFAULT_SETTINGS, transactions: await db.transactions.toArray(), budgets: [], goals: [] });
    expect(await snapshot()).toMatchObject({ spentPaise: 7550, review: [] });
    await restoreTransaction(capture.id);
    expect(await snapshot()).toMatchObject({ spentPaise: 7550, review: [{ id: 'capture' }] });
  });
});

describe('suspected duplicate evidence', () => {
  it('matches the same account, type, amount and close merchant or corroborated card digits', () => {
    const capture = row('capture', { needsReview: true, merchant: '  CAMPUS  CAFE  ' });
    const near = row('near', { occurredAt: new Date(2026, 11, 6, 10, 2).toISOString() });
    expect(suspectedDuplicate(capture, [near])).toBe(near);
    const cardCapture = { ...capture, merchant: null, last4: '1234' };
    const cardMatch = { ...near, source: 'EMAIL' as const, last4: '1234' };
    expect(suspectedDuplicate(cardCapture, [cardMatch])).toBe(cardMatch);
    expect(suspectedDuplicate({ ...cardCapture, refNo: 'same-ref' }, [{ ...cardMatch, refNo: 'same-ref' }])?.id).toBe(near.id);
  });

  it('requires corroboration and rules out contradictory references, cards, merchants and accounts', () => {
    const capture = row('capture', { needsReview: true, refNo: 'first-ref', last4: '1234' });
    const mismatches: Partial<LocalTransaction>[] = [
      { accountId: 'cash' }, { type: 'INCOME' }, { amountPaise: 7000 }, { merchant: 'Different place' },
      { merchant: null }, { last4: '5678' }, { refNo: 'another-ref' }, { deletedAt: now.toISOString() },
      { needsReview: true }, { occurredAt: new Date(2026, 11, 6, 10, 6).toISOString() },
    ];
    for (const mismatch of mismatches) expect(suspectedDuplicate(capture, [row('existing', mismatch)])).toBeUndefined();
  });
});
