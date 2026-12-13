import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countPending, db, DEFAULT_SETTINGS, getPendingSettings, loadSettings, saveSettings, wipeLocal, type LocalTransaction } from './db';
import { completeOnboarding, exportCsv, profileNameError, updateAllowance, updateProfile } from './store';

vi.mock('./sync', () => ({ requestSync: vi.fn() }));

beforeEach(async () => wipeLocal());

describe('local profile settings', () => {
  it('requires a name during onboarding and stores a trimmed valid name', async () => {
    const setup = { allowancePaise: 500_000, cycleStartDay: 25 };
    expect(profileNameError('   ')).toBe('Enter your name.');
    expect(profileNameError('a'.repeat(41))).toBe('Use 40 characters or fewer.');
    await expect(completeOnboarding({ ...setup, name: '   ' })).rejects.toThrow('Enter your name.');
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(await db.budgets.count()).toBe(0);

    await completeOnboarding({ ...setup, name: '  Asha Rao  ' });
    expect(await loadSettings()).toMatchObject({ ...setup, name: 'Asha Rao', onboarded: true });
    expect(await getPendingSettings()).toEqual(['name', 'allowancePaise', 'cycleStartDay']);
  });

  it('can set or clear a photo for a legacy unnamed wallet and reopen it without changing the name', async () => {
    await saveSettings({ onboarded: true, name: '', allowancePaise: 12_000 });
    await updateProfile({ photo: 'data:image/jpeg;base64,/9j/AAAA' });
    db.close();
    await db.open();

    expect(await loadSettings()).toMatchObject({ name: '', photo: 'data:image/jpeg;base64,/9j/AAAA', allowancePaise: 12_000 });
    expect(await getPendingSettings()).toEqual(['photo']);
    expect(await countPending()).toBe(1);
    await expect(updateProfile({ name: '   ' })).rejects.toThrow('Enter your name.');
    await updateProfile({ photo: null });
    expect(await loadSettings()).toMatchObject({ name: '', photo: null });
    expect(await getPendingSettings()).toEqual(['photo']);
  });

  it('keeps concurrent name, photo and allowance changes together', async () => {
    await Promise.all([
      updateProfile({ name: '  Asha  ' }),
      updateProfile({ photo: 'data:image/jpeg;base64,/9j/AAAA' }),
      updateAllowance({ allowancePaise: 42_000, cycleStartDay: 8 }),
    ]);
    expect(await loadSettings()).toMatchObject({
      name: 'Asha', photo: 'data:image/jpeg;base64,/9j/AAAA', allowancePaise: 42_000, cycleStartDay: 8,
    });
    expect(await getPendingSettings()).toEqual(['name', 'photo', 'allowancePaise', 'cycleStartDay']);
  });
});

describe('local CSV export', () => {
  const expense: LocalTransaction = {
    id: 'expense', type: 'EXPENSE', amountPaise: 7550, categoryId: 'canteen', accountId: 'upi',
    occurredAt: '2026-12-06T07:00:00.000Z', note: '', merchant: null, source: 'MANUAL', synced: false,
  };

  it('exports exact amounts, dates, categories and review status, including unconfirmed and offline entries', async () => {
    await db.transactions.bulkAdd([
      { ...expense, id: 'deleted', deletedAt: '2026-12-06T08:00:00.000Z' },
      { ...expense, needsReview: true, source: 'SMS', merchant: 'Cafe, "Chai"', note: 'first\nsecond' },
      { ...expense, id: 'income', type: 'INCOME', amountPaise: 123450, categoryId: 'allowance',
        accountId: 'bank', occurredAt: '2026-12-06T06:00:00.000Z', needsReview: false, note: 'Hostel ₹' },
      { ...expense, id: 'offline', amountPaise: 10000, occurredAt: '2026-12-06T09:00:00.000Z' },
    ]);

    expect(await exportCsv()).toBe([
      '"Date","Type","Amount (INR)","Category","Account","Merchant","Note","Source","Needs review"',
      '"2026-12-06T06:00:00.000Z","INCOME","1234.50","Allowance","bank","","Hostel ₹","MANUAL","no"',
      '"2026-12-06T07:00:00.000Z","EXPENSE","75.50","Canteen","upi","Cafe, ""Chai""","first\nsecond","SMS","yes"',
      '"2026-12-06T09:00:00.000Z","EXPENSE","100.00","Canteen","upi","","","MANUAL","no"',
    ].join('\n'));
  });

  it('neutralizes formulas after leading spaces and controls and retains ordinary punctuation', async () => {
    const values = ['=1+1', '  +1', '\t-1', '\r@SUM(1)', '\nplain', '\u200B＝1+1', '"tea", ordinary'];
    await db.transactions.bulkAdd(values.map((note, i) => ({ ...expense, id: String(i), note, merchant: note })));

    const csv = await exportCsv();
    for (const value of values.slice(0, -1)) {
      expect(csv).toContain(`"'${value}","'${value}","MANUAL","no"`);
    }
    expect(csv).toContain('"""tea"", ordinary","""tea"", ordinary","MANUAL","no"');
  });
});
