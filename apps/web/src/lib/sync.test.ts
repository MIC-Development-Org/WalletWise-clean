import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountDTO, BudgetDTO, MeDTO, PushResult, SyncChanges, TransactionDTO } from '@money-tracker/shared';

/** A scripted server, so we can test exactly how the device reacts to each answer. */
const server = {
  me: { id: 'u1', email: 'a@b.co', name: 'A', photo: null, allowancePaise: 0, cycleStartDay: 1 } as MeDTO,
  accounts: [
    { id: 'srv-cash', name: 'Cash', type: 'CASH' },
    { id: 'srv-upi', name: 'UPI', type: 'UPI' },
    { id: 'srv-bank', name: 'Bank', type: 'BANK' },
    { id: 'srv-wallet', name: 'Wallet', type: 'WALLET' },
  ] as AccountDTO[],
  push: vi.fn<(body: Record<string, unknown[]>) => PushResult | Promise<PushResult>>(),
  changes: vi.fn<(query: URLSearchParams) => SyncChanges | Promise<SyncChanges>>(),
  budgets: vi.fn<() => BudgetDTO[]>(),
  puts: [] as unknown[],
  onProfilePut: vi.fn<() => void | Promise<void>>(),
  removeAccount: vi.fn<(password: string) => Promise<void>>(),
};

vi.mock('./api', () => ({
  hasSession: () => true,
  sessionScope: vi.fn(() => 'test-session'),
  clearSession: vi.fn(() => 'test-session'),
  logout: vi.fn(async () => 'test-session'),
  api: vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === '/api/v1/accounts') return server.accounts;
    if (path === '/api/v1/budgets') return server.budgets();
    if (path === '/api/v1/me') {
      if (init?.method === 'PUT') {
        const fields = JSON.parse(init.body!);
        server.puts.push(fields);
        await server.onProfilePut();
        server.me = { ...server.me, ...fields };
        return server.me;
      }
      if (init?.method === 'DELETE') return server.removeAccount(JSON.parse(init.body!).password);
      return server.me;
    }
    if (path === '/api/v1/sync/push') return server.push(JSON.parse(init!.body!));
    if (path.startsWith('/api/v1/sync/changes')) return server.changes(new URLSearchParams(path.split('?')[1]));
    throw new Error(`unexpected call ${path}`);
  }),
}));

const { db, getMeta, getPendingSettings, loadSettings, saveSettings, wipeLocal } = await import('./db');
const { clearSession, sessionScope } = await import('./api');
const sync = await import('./sync');
const { buildSnapshot } = await import('./snapshot');
const { acceptReview, addToGoal, editGoal, setBudget, subtractFromGoal, updateProfile } = await import('./store');

const emptyPush = (over: Partial<PushResult> = {}): PushResult => ({ applied: [], conflicts: [], duplicates: [], flagged: [], rejected: [], ...over });
const emptyChanges = (over: Partial<SyncChanges> = {}): SyncChanges => ({
  cursor: '2026-11-01T00:00:00.000Z',
  hasMore: false,
  me: server.me,
  accounts: server.accounts,
  transactions: [],
  budgets: [],
  goals: [],
  ...over,
});

const txn = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  type: 'EXPENSE' as const,
  amountPaise: 8500,
  accountId: 'upi' as const,
  categoryId: 'canteen',
  occurredAt: '2026-11-10T10:00:00.000Z',
  note: '',
  merchant: 'Canteen',
  source: 'MANUAL' as const,
  synced: false,
  version: 0,
  modifiedAt: 'v1',
  ...over,
});

const serverTxn = (id: string, over: Partial<TransactionDTO> = {}): TransactionDTO => ({
  id,
  type: 'EXPENSE',
  amountPaise: 8500,
  accountId: 'srv-upi',
  categoryId: 'canteen',
  occurredAt: '2026-11-10T10:00:00.000Z',
  note: '',
  merchant: 'Canteen',
  source: 'MANUAL',
  refNo: null,
  last4: null,
  needsReview: false,
  deletedAt: null,
  version: 1,
  updatedAt: '2026-11-10T10:00:01.000Z',
  ...over,
});

beforeEach(async () => {
  await wipeLocal();
  server.me = { id: 'u1', email: 'a@b.co', name: 'A', photo: null, allowancePaise: 0, cycleStartDay: 1 };
  server.puts = [];
  server.onProfilePut.mockReset();
  server.removeAccount.mockReset().mockResolvedValue(undefined);
  vi.mocked(clearSession).mockClear();
  vi.mocked(sessionScope).mockReturnValue('test-session');
  server.push.mockReset().mockReturnValue(emptyPush());
  server.changes.mockReset().mockReturnValue(emptyChanges());
  server.budgets.mockReset().mockReturnValue([]);
});

describe('mapping', () => {
  it('maps local account ids to the server accounts and back', () => {
    const maps = sync.buildAccountMaps(server.accounts);
    expect(maps.toServer.upi).toBe('srv-upi');
    expect(maps.toLocal.get('srv-bank')).toBe('bank');
    const pushed = sync.toPushTransaction(txn('a') as never, maps)!;
    expect(pushed.accountId).toBe('srv-upi');
    expect(pushed.baseVersion).toBe(0);
    expect(sync.fromServerTransaction(serverTxn('a'), maps).accountId).toBe('upi');
  });

  it('does not push a row whose account the server does not know', () => {
    expect(sync.toPushTransaction(txn('a') as never, { toServer: {}, toLocal: new Map() })).toBeNull();
  });
});

describe('push', () => {
  it('sends pending rows and marks them synced with the server version', async () => {
    await db.transactions.bulkAdd([txn('t1'), txn('t2', { amountPaise: 1000 })] as never);
    server.push.mockImplementation((body) =>
      emptyPush({ applied: (body.transactions as { id: string }[]).map((t) => ({ kind: 'transaction' as const, id: t.id, version: 1 })) }),
    );
    await sync.syncNow();
    const rows = await db.transactions.toArray();
    expect(rows.every((r) => r.synced && r.version === 1)).toBe(true);
    expect(server.push).toHaveBeenCalledTimes(1);
    expect((server.push.mock.calls[0]![0].transactions as { accountId: string }[])[0]!.accountId).toBe('srv-upi');
  });

  it('does not send rows that are already synced', async () => {
    await db.transactions.add(txn('t1', { synced: true, version: 1 }) as never);
    await sync.syncNow();
    expect(server.push).not.toHaveBeenCalled();
  });

  it('lets the server version win a conflict', async () => {
    await db.transactions.add(txn('t1', { amountPaise: 1111, version: 1 }) as never);
    server.push.mockReturnValue(emptyPush({ conflicts: [{ kind: 'transaction', id: 't1', server: serverTxn('t1', { amountPaise: 9999, version: 3 }) }] }));
    await sync.syncNow();
    const row = (await db.transactions.get('t1'))!;
    expect(row.amountPaise).toBe(9999);
    expect(row.version).toBe(3);
    expect(row.synced).toBe(true);
  });

  it('drops a local copy the server says is a duplicate, and keeps one record', async () => {
    await db.transactions.add(txn('copy', { refNo: '123' }) as never);
    server.push.mockReturnValue(emptyPush({ duplicates: [{ id: 'copy', existingId: 'orig' }] }));
    await sync.syncNow();
    expect(await db.transactions.get('copy')).toBeUndefined();
  });

  it('keeps a row pending if it changed while the request was in flight', async () => {
    await db.transactions.add(txn('t1') as never);
    server.push.mockImplementation(() => {
      // The user edits the row while the push is on its way.
      void db.transactions.update('t1', { amountPaise: 7777, modifiedAt: 'v2', synced: false });
      return emptyPush({ applied: [{ kind: 'transaction', id: 't1', version: 1 }] });
    });
    await sync.syncNow();
    // The second round pushes the edit with the new base version.
    const row = (await db.transactions.get('t1'))!;
    expect(row.amountPaise).toBe(7777);
    expect(server.push.mock.calls.length).toBeGreaterThan(1);
    expect((server.push.mock.calls[1]![0].transactions as { baseVersion: number }[])[0]!.baseVersion).toBe(1);
  });

  it('ignores an older refusal and pushes the corrected Review revision', async () => {
    const modifiedAt = '2026-12-06T10:00:00.000Z';
    await db.transactions.add(txn('income', { type: 'INCOME', needsReview: true, modifiedAt, version: 2 }) as never);
    server.push.mockImplementationOnce(async (body) => {
      expect(body.transactions?.[0]).toMatchObject({ categoryId: 'canteen', needsReview: true, baseVersion: 2 });
      await acceptReview('income', 'stipend');
      return emptyPush({ rejected: [{ kind: 'transaction', id: 'income', reason: 'unknown_category' }] });
    }).mockImplementationOnce((body) => {
      expect(body.transactions?.[0]).toMatchObject({ categoryId: 'stipend', needsReview: false, baseVersion: 2 });
      return emptyPush({ applied: [{ kind: 'transaction', id: 'income', version: 3 }] });
    });

    await sync.syncNow();
    expect(server.push).toHaveBeenCalledTimes(2);
    expect(await db.transactions.get('income')).toMatchObject({ categoryId: 'stipend', needsReview: false, synced: true, syncError: null, version: 3 });
    expect(sync.useSyncState.getState().refused).toBe(0);
  });

  it('keeps a newer revision pending offline even if an older tab reused the edit timestamp', async () => {
    await db.transactions.add(txn('row', { needsReview: true }) as never);
    server.push.mockImplementationOnce(async () => {
      await db.transactions.update('row', { categoryId: 'mess', needsReview: false });
      return emptyPush({ rejected: [{ kind: 'transaction', id: 'row', reason: 'unknown_category' }] });
    }).mockImplementationOnce(() => { throw new TypeError('Network unavailable'); });

    await sync.syncNow();
    expect(server.push).toHaveBeenCalledTimes(2);
    expect(await db.transactions.get('row')).toMatchObject({ categoryId: 'mess', needsReview: false, synced: false });
    expect((await db.transactions.get('row'))?.syncError).toBeUndefined();
    expect(sync.useSyncState.getState().phase).toBe('offline');
  });

  it('pushes budgets and goals with soft deletes', async () => {
    await db.budgets.add({ id: 'b1', categoryId: 'canteen', period: 'WEEKLY', limitPaise: 120000, synced: false, version: 2, deletedAt: '2026-11-11T00:00:00.000Z', modifiedAt: 'v1' });
    await db.goals.add({ id: 'g1', name: 'Headphones', targetPaise: 300000, savedPaise: 0, deadline: null, synced: false, version: 0, modifiedAt: 'v1' });
    server.push.mockReturnValue(emptyPush({ applied: [{ kind: 'budget', id: 'b1', version: 3 }, { kind: 'goal', id: 'g1', version: 1 }] }));
    await sync.syncNow();
    const body = server.push.mock.calls[0]![0] as { budgets: { baseVersion: number; deletedAt: string }[]; goals: unknown[] };
    expect(body.budgets[0]).toMatchObject({ period: 'WEEKLY', baseVersion: 2, deletedAt: '2026-11-11T00:00:00.000Z' });
    expect((await db.budgets.get('b1'))!.version).toBe(3);
    expect((await db.goals.get('g1'))!.synced).toBe(true);
  });

  it('retries a refused batch row by row, so one bad row does not block the others', async () => {
    await db.transactions.bulkAdd([txn('good'), txn('bad')] as never);
    server.push.mockImplementation((body) => {
      const rows = body.transactions as { id: string }[];
      if (rows.length > 1) throw new Error('invalid_request');
      if (rows[0]!.id === 'bad') throw new Error('invalid_request');
      return emptyPush({ applied: [{ kind: 'transaction', id: rows[0]!.id, version: 1 }] });
    });
    await sync.syncNow();
    expect((await db.transactions.get('good'))!.synced).toBe(true);
    const bad = (await db.transactions.get('bad'))!;
    expect(bad.syncError).toBe('invalid_request');
    expect(bad.synced).toBe(true); // not retried forever
    expect(sync.useSyncState.getState().refused).toBe(1);
  });
});

describe('pull', () => {
  it('refreshes the pending Review count on pull without counting confirmed or deleted rows', async () => {
    const currentReview = async () => buildSnapshot({
      now: new Date('2026-12-06T12:00:00.000Z'), settings: await loadSettings(),
      transactions: await db.transactions.toArray(), budgets: [], goals: [],
    }).review.length;
    const flagged = serverTxn('capture', { needsReview: true });
    server.changes.mockReturnValueOnce(emptyChanges({
      transactions: [serverTxn('similar-confirmed'), flagged, serverTxn('deleted', { needsReview: true, deletedAt: '2026-12-06T11:00:00.000Z' })],
    })).mockReturnValueOnce(emptyChanges({
      transactions: [{ ...flagged, needsReview: false, version: 2 }],
    }));

    await sync.syncNow();
    expect(await currentReview()).toBe(1);
    db.close();
    await db.open();
    expect(await currentReview()).toBe(1);
    await sync.syncNow();
    expect(await currentReview()).toBe(0);
  });

  it('stores server rows and saves the cursor', async () => {
    server.changes.mockReturnValue(emptyChanges({ cursor: '2026-11-11T09:00:00.000Z', transactions: [serverTxn('s1', { accountId: 'srv-bank' })] }));
    await sync.syncNow();
    const row = (await db.transactions.get('s1'))!;
    expect(row).toMatchObject({ accountId: 'bank', synced: true, version: 1 });
    expect(await getMeta('syncCursor')).toBe('2026-11-11T09:00:00.000Z');
  });

  it('passes the cursor on the next call and pages until there is no more', async () => {
    server.changes
      .mockReturnValueOnce(emptyChanges({ cursor: 'c1', hasMore: true, transactions: [serverTxn('a')] }))
      .mockReturnValueOnce(emptyChanges({ cursor: 'c2', hasMore: false, transactions: [serverTxn('b')] }));
    await sync.syncNow();
    expect(server.changes.mock.calls[1]![0].get('cursor')).toBe('c1');
    expect(await db.transactions.count()).toBe(2);
  });

  it('never overwrites a row that has local changes waiting', async () => {
    await db.transactions.add(txn('t1', { amountPaise: 5555, version: 1 }) as never);
    server.push.mockReturnValue(emptyPush({ rejected: [] }));
    // The push finds nothing to apply (scripted), so the row stays pending while the pull runs.
    server.push.mockImplementation(() => {
      throw new TypeError('Failed to fetch');
    });
    await sync.syncNow();
    expect(sync.useSyncState.getState().phase).toBe('offline');
    expect((await db.transactions.get('t1'))!.amountPaise).toBe(5555);
  });

  it('keeps a deletion for a row we have, and ignores one for a row we never had', async () => {
    await db.transactions.add(txn('mine', { synced: true, version: 1 }) as never);
    server.changes.mockReturnValue(
      emptyChanges({
        transactions: [
          serverTxn('mine', { deletedAt: '2026-11-12T00:00:00.000Z', version: 2 }),
          serverTxn('stranger', { deletedAt: '2026-11-12T00:00:00.000Z', version: 2 }),
        ],
      }),
    );
    await sync.syncNow();
    expect((await db.transactions.get('mine'))!.deletedAt).not.toBeNull();
    expect(await db.transactions.get('stranger')).toBeUndefined();
  });

  it('ignores an older server version than the one we already have', async () => {
    await db.transactions.add(txn('t1', { synced: true, version: 5, amountPaise: 4242 }) as never);
    server.changes.mockReturnValue(emptyChanges({ transactions: [serverTxn('t1', { version: 3, amountPaise: 1 })] }));
    await sync.syncNow();
    expect((await db.transactions.get('t1'))!.amountPaise).toBe(4242);
  });
});

describe('identity and settings', () => {
  it('sends the allowance up when a guest signs in to a new account', async () => {
    await db.meta.put({ key: 'settings', value: { onboarded: true, name: 'Arjun', allowancePaise: 800000, cycleStartDay: 5 } });
    await sync.syncNow();
    expect(server.puts[0]).toEqual({ name: 'Arjun', allowancePaise: 800000, cycleStartDay: 5 });
    expect(await getMeta('settingsDirty')).toBe(false);
  });

  it('a new device for an existing account picks up the allowance and skips onboarding', async () => {
    server.me = { ...server.me, allowancePaise: 600000, cycleStartDay: 10, name: 'Asha' };
    await sync.syncNow();
    expect(await getMeta('settings')).toMatchObject({ onboarded: true, allowancePaise: 600000, cycleStartDay: 10, name: 'Asha' });
  });

  it('sends a changed photo up, and only when it changed here', async () => {
    const photo = 'data:image/jpeg;base64,/9j/AAAA';
    await db.meta.put({ key: 'settings', value: { onboarded: true, name: 'Arjun', photo, allowancePaise: 800000, cycleStartDay: 1 } });
    await db.meta.put({ key: 'settingsDirty', value: true });
    await db.meta.put({ key: 'photoDirty', value: true });
    await sync.syncNow();
    expect(server.puts[0]).toMatchObject({ photo });
    expect(await getMeta('photoDirty')).toBe(false);

    // Now an allowance change alone must not send the photo, so it cannot overwrite one set elsewhere.
    server.puts = [];
    await db.meta.put({ key: 'settingsDirty', value: true });
    await sync.syncNow();
    expect(server.puts[0]).not.toHaveProperty('photo');
  });

  it('removes the photo on the server when it is cleared here', async () => {
    await db.meta.put({ key: 'settings', value: { onboarded: true, name: 'Arjun', photo: null, allowancePaise: 800000, cycleStartDay: 1 } });
    await db.meta.put({ key: 'settingsDirty', value: true });
    await db.meta.put({ key: 'photoDirty', value: true });
    await sync.syncNow();
    expect(server.puts[0]).toHaveProperty('photo', null);
  });

  it('picks up the name and photo from the account on another device', async () => {
    server.me = { ...server.me, name: 'Asha', photo: 'data:image/jpeg;base64,/9j/BBBB' };
    await sync.syncNow();
    expect(await getMeta('settings')).toMatchObject({ name: 'Asha', photo: 'data:image/jpeg;base64,/9j/BBBB' });
  });

  it('uploads and clears a photo without sending a stale name or allowance', async () => {
    server.me = { ...server.me, name: 'New account name', allowancePaise: 600_000, cycleStartDay: 10 };
    await saveSettings({ onboarded: true, name: '', allowancePaise: 450_000, cycleStartDay: 3 });
    const photo = 'data:image/jpeg;base64,/9j/AAAA';
    await updateProfile({ photo });
    await sync.syncNow();
    expect(server.puts).toEqual([{ photo }]);
    expect(await loadSettings()).toMatchObject({ name: 'New account name', photo, allowancePaise: 600_000, cycleStartDay: 10 });
    expect(await getPendingSettings()).toEqual([]);

    await updateProfile({ photo: null });
    await sync.syncNow();
    expect(server.puts).toEqual([{ photo }, { photo: null }]);
    expect(await loadSettings()).toMatchObject({ name: 'New account name', photo: null });
  });

  it('preserves edits made while an earlier profile update is in flight', async () => {
    server.me = { ...server.me, allowancePaise: 600_000 };
    await saveSettings({ onboarded: true, name: 'A', allowancePaise: 600_000 });
    await updateProfile({ name: 'Asha' });
    const photo = 'data:image/jpeg;base64,/9j/BBBB';
    server.onProfilePut.mockImplementationOnce(async () => {
      await updateProfile({ name: 'Asha Rao', photo });
    });
    await sync.syncNow();
    expect(server.puts).toEqual([{ name: 'Asha' }]);
    expect(await loadSettings()).toMatchObject({ name: 'Asha Rao', photo });
    expect(await getPendingSettings()).toEqual(['name', 'photo']);

    await sync.syncNow();
    expect(server.puts).toEqual([{ name: 'Asha' }, { name: 'Asha Rao', photo }]);
    db.close();
    await db.open();
    expect(await loadSettings()).toMatchObject({ name: 'Asha Rao', photo });
    expect(await getPendingSettings()).toEqual([]);
  });

  it("never mixes in another account's data left on this device", async () => {
    await db.meta.put({ key: 'userId', value: 'someone-else' });
    await db.meta.put({ key: 'devicePin', value: { ownerId: 'someone-else' } });
    await db.transactions.add(txn('theirs', { synced: true, version: 1 }) as never);
    await sync.syncNow();
    expect(await db.transactions.get('theirs')).toBeUndefined();
    expect(await getMeta('devicePin')).toBeUndefined();
    expect(await getMeta('userId')).toBe('u1');
  });

  it('drops a response from the old account after another tab changes the session', async () => {
    server.changes.mockImplementationOnce(async () => {
      vi.mocked(sessionScope).mockReturnValue('another-tab-session');
      await wipeLocal();
      await db.meta.put({ key: 'userId', value: 'new-owner' });
      return emptyChanges({ transactions: [serverTxn('old-owner-row')] });
    });

    await sync.syncNow();
    expect(await db.transactions.count()).toBe(0);
    expect(await getMeta('syncCursor')).toBeUndefined();
    expect(await getMeta('userId')).toBe('new-owner');
  });
});

describe('sign out', () => {
  it('is blocked while changes are not yet on the server, so nothing is lost', async () => {
    await db.transactions.add(txn('t1') as never);
    server.push.mockImplementation(() => {
      throw new TypeError('Failed to fetch');
    });
    const r = await sync.signOut();
    expect(r).toEqual({ ok: false, unsynced: 1 });
    expect(await db.transactions.count()).toBe(1);
  });

  it('clears this device once everything is synced', async () => {
    await db.transactions.add(txn('t1', { synced: true, version: 1 }) as never);
    const r = await sync.signOut();
    expect(r).toEqual({ ok: true });
    expect(await db.transactions.count()).toBe(0);
    expect(sync.useSyncState.getState().phase).toBe('signed-out');
  });
});

describe('account deletion', () => {
  it.each([new Error('invalid_credentials'), new TypeError('Network unavailable')])(
    'preserves local data and session when the deletion fails: %s',
    async (error) => {
      await db.transactions.add(txn('t1') as never);
      await saveSettings({ name: 'Disposable test account' });
      server.removeAccount.mockRejectedValueOnce(error);

      await expect(sync.deleteAccount('synthetic-password')).rejects.toThrow(error.message);
      expect(vi.mocked(clearSession)).not.toHaveBeenCalled();
      expect(await db.transactions.count()).toBe(1);
      expect(await loadSettings()).toMatchObject({ name: 'Disposable test account' });
    },
  );

  it('waits for an in-flight pull, blocks another sync and clears all tables after success', async () => {
    await db.budgets.add({ id: 'b1', categoryId: null, period: 'MONTHLY', limitPaise: 12000, synced: true });
    await db.goals.add({ id: 'g1', name: 'Sample goal', targetPaise: 12000, savedPaise: 50, deadline: null, synced: true });
    await saveSettings({ name: 'Disposable test account', photo: 'data:image/jpeg;base64,/9j/AA' });
    await db.meta.put({ key: 'devicePin', value: { ownerId: 'u1' } });
    let releasePull!: () => void;
    const waitForRelease = new Promise<void>((resolve) => { releasePull = resolve; });
    let startedPull!: () => void;
    const pulling = new Promise<void>((resolve) => { startedPull = resolve; });
    server.changes.mockImplementationOnce(async () => {
      startedPull();
      await waitForRelease;
      return emptyChanges({ transactions: [serverTxn('last-pull')] });
    });

    const inFlight = sync.syncNow();
    await pulling;
    const deleting = sync.deleteAccount('synthetic-password');
    await sync.syncNow();
    expect(server.removeAccount).not.toHaveBeenCalled();
    releasePull();
    await Promise.all([inFlight, deleting]);

    expect(server.removeAccount).toHaveBeenCalledExactlyOnceWith('synthetic-password');
    expect(server.changes).toHaveBeenCalledTimes(1);
    expect(clearSession).toHaveBeenCalledOnce();
    expect(await Promise.all([db.transactions.count(), db.budgets.count(), db.goals.count(), db.meta.count()])).toEqual([0, 0, 0, 0]);
    expect(sync.useSyncState.getState().phase).toBe('signed-out');
  });
});

describe('budget period synchronization', () => {
  const serverBudget = (id: string, over: Partial<BudgetDTO> = {}): BudgetDTO => ({
    id, categoryId: 'mess', period: 'WEEKLY', limitPaise: 25_000,
    deletedAt: null, version: 2, updatedAt: '2026-11-10T10:00:00.000Z', ...over,
  });

  it('keeps a newer local budget edit pending when an older push acknowledgement arrives', async () => {
    await setBudget('mess', 10_000, 'WEEKLY');
    const initial = await db.budgets.toArray();
    const firstMarker = initial[0]!.modifiedAt!;
    server.push.mockImplementationOnce(async () => {
      await setBudget('mess', 20_000, 'WEEKLY');
      return emptyPush({ applied: [{ kind: 'budget', id: initial[0]!.id, version: 2 }] });
    });
    server.push.mockImplementationOnce((body) => emptyPush({
      applied: (body.budgets as { id: string }[]).map((budget) => ({ kind: 'budget', id: budget.id, version: 3 })),
    }));
    await sync.syncNow();
    const budget = await db.budgets.get(initial[0]!.id);
    expect(budget).toMatchObject({ limitPaise: 20_000, synced: true, version: 3 });
    expect(Date.parse(budget!.modifiedAt!)).toBeGreaterThan(Date.parse(firstMarker));
    expect(server.push.mock.calls.map(([body]) => (body.budgets as { limitPaise: number }[])[0]?.limitPaise)).toEqual([10_000, 20_000]);
  });

  it('round-trips both periods in the same scope, including a legacy local monthly creation', async () => {
    await db.budgets.bulkAdd([
      { id: 'weekly', categoryId: 'mess', period: 'WEEKLY', limitPaise: 25_000, synced: false },
      { id: 'monthly', categoryId: 'mess', limitPaise: 100_000, synced: false },
    ]);
    server.push.mockReturnValue(emptyPush({ applied: [
      { kind: 'budget', id: 'monthly', version: 2 }, { kind: 'budget', id: 'weekly', version: 2 },
    ] }));
    server.changes.mockReturnValue(emptyChanges({
      budgets: [serverBudget('weekly'), serverBudget('monthly', { period: 'MONTHLY', limitPaise: 100_000 })],
    }));

    await sync.syncNow();
    expect(server.push.mock.calls[0]?.[0].budgets).toEqual([
      expect.objectContaining({ id: 'monthly', period: 'MONTHLY' }),
      expect.objectContaining({ id: 'weekly', period: 'WEEKLY' }),
    ]);
    expect(server.budgets).not.toHaveBeenCalled();
    db.close();
    await db.open();
    expect((await db.budgets.toArray()).map(({ id, period, synced }) => ({ id, period, synced }))).toEqual([
      { id: 'monthly', period: 'MONTHLY', synced: true },
      { id: 'weekly', period: 'WEEKLY', synced: true },
    ]);
  });

  it('looks up a cached weekly period before push without changing a pending limit edit or cursor', async () => {
    await db.meta.put({ key: 'syncCursor', value: 'old-cursor' });
    await db.budgets.add({ id: 'cached', categoryId: 'mess', limitPaise: 28_000, version: 2, modifiedAt: 'local-edit', synced: false });
    server.budgets.mockReturnValue([serverBudget('cached')]);
    server.push.mockReturnValue(emptyPush({ applied: [{ kind: 'budget', id: 'cached', version: 3 }] }));

    await sync.syncNow();
    expect(server.push.mock.calls[0]?.[0].budgets).toEqual([
      expect.objectContaining({ id: 'cached', period: 'WEEKLY', limitPaise: 28_000, baseVersion: 2 }),
    ]);
    expect(server.changes.mock.calls[0]?.[0].get('cursor')).toBe('old-cursor');
    expect(await db.budgets.get('cached')).toMatchObject({
      period: 'WEEKLY', limitPaise: 28_000, version: 3, modifiedAt: 'local-edit', synced: true,
    });
  });

  it('restores clean legacy rows that the sync cursor has already passed', async () => {
    await db.budgets.bulkAdd([
      { id: 'clean-weekly', categoryId: null, limitPaise: 25_000, version: 2, synced: true },
      { id: 'clean-monthly', categoryId: null, limitPaise: 100_000, version: 2, synced: true },
    ]);
    server.budgets.mockReturnValue([serverBudget('clean-weekly'), serverBudget('clean-monthly', { period: 'MONTHLY' })]);

    await sync.syncNow();

    expect(server.push).not.toHaveBeenCalled();
    expect(await db.budgets.get('clean-weekly')).toMatchObject({ period: 'WEEKLY', limitPaise: 25_000 });
    expect(await db.budgets.get('clean-monthly')).toMatchObject({ period: 'MONTHLY', limitPaise: 100_000 });
  });

  it('does not guess a missing server period when the lookup fails and continues unrelated sync', async () => {
    const uncertain = { id: 'uncertain', categoryId: 'mess', limitPaise: 25_000, version: 2, synced: false };
    await db.budgets.add(uncertain);
    await db.transactions.add(txn('valid') as never);
    server.budgets.mockImplementation(() => { throw new Error('budget lookup failed'); });
    server.push.mockReturnValue(emptyPush({ applied: [{ kind: 'transaction', id: 'valid', version: 1 }] }));

    await sync.syncNow();
    expect(server.push.mock.calls[0]?.[0].budgets).toEqual([]);
    expect(await db.budgets.get('uncertain')).toEqual(uncertain);
    expect(await db.transactions.get('valid')).toMatchObject({ synced: true });
  });

  it('recovers the period from a pulled deletion without overwriting a pending local edit', async () => {
    await db.budgets.add({ id: 'deleted', categoryId: 'mess', limitPaise: 31_000, version: 2, synced: false });
    server.changes.mockReturnValue(emptyChanges({
      budgets: [serverBudget('deleted', { version: 3, deletedAt: '2026-11-11T00:00:00.000Z' })],
    }));

    await sync.syncNow();

    expect(server.push).not.toHaveBeenCalled();
    expect(await db.budgets.get('deleted')).toMatchObject({ period: 'WEEKLY', limitPaise: 31_000, version: 2, synced: false });
  });

  it('keeps server duplicates and the authoritative period on a budget conflict', async () => {
    await db.budgets.add({ id: 'b', categoryId: 'mess', period: 'WEEKLY', limitPaise: 31_000, version: 1, synced: false });
    server.push.mockReturnValue(emptyPush({
      conflicts: [{ kind: 'budget', id: 'b', server: serverBudget('b', { limitPaise: 32_000 }) }],
    }));
    server.changes.mockReturnValue(emptyChanges({ budgets: [serverBudget('different-id')] }));

    await sync.syncNow();

    expect(await db.budgets.get('b')).toMatchObject({ period: 'WEEKLY', limitPaise: 32_000, synced: true });
    expect(await db.budgets.get('different-id')).toMatchObject({ period: 'WEEKLY', synced: true });
    expect(await db.budgets.count()).toBe(2);
  });
});

describe('savings goal editing sync', () => {
  it('uploads an offline goal edit and pulls it back with the same contribution total', async () => {
    const original = { id: 'goal-1', name: 'Headphones', targetPaise: 100_000, savedPaise: 62_525, deadline: '2020-12-05', version: 3 };
    await db.goals.add({ ...original, synced: true });
    const fields = { name: 'Headphones and case', targetPaise: 120_000, deadline: null };
    expect(await editGoal(original.id, fields)).toBe(true);

    server.push.mockImplementationOnce(() => { throw new TypeError('Network unavailable'); });
    await sync.syncNow();
    expect(sync.useSyncState.getState().phase).toBe('offline');
    expect(await db.goals.get(original.id)).toMatchObject({ ...fields, synced: false, savedPaise: 62_525 });

    server.push.mockImplementationOnce((body) => {
      expect(body.goals).toEqual([{ ...fields, id: original.id, savedPaise: 62_525, baseVersion: 3, deletedAt: null }]);
      return emptyPush({ applied: [{ kind: 'goal', id: original.id, version: 4 }] });
    });
    const updated = { ...original, ...fields, version: 4, deletedAt: null, updatedAt: '2026-12-06T12:00:00.000Z' };
    server.changes.mockReturnValueOnce(emptyChanges({ goals: [updated] }));
    await sync.syncNow();

    db.close();
    await db.open();
    expect(await db.goals.get(original.id)).toMatchObject({ ...fields, savedPaise: 62_525, version: 4, synced: true });
    expect(await db.goals.count()).toBe(1);
  });

  it('keeps a newer server contribution when an offline metadata edit conflicts', async () => {
    const original = { id: 'goal-1', name: 'Headphones', targetPaise: 100_000, savedPaise: 62_525, deadline: null, version: 3 };
    await db.goals.add({ ...original, synced: true });
    await editGoal(original.id, { name: 'New name', targetPaise: 120_000, deadline: null });

    const updated = { ...original, savedPaise: 72_525, version: 4, deletedAt: null, updatedAt: '2026-12-06T12:00:00.000Z' };
    server.push.mockReturnValueOnce(emptyPush({ conflicts: [{ kind: 'goal', id: original.id, server: updated }] }));
    server.changes.mockReturnValueOnce(emptyChanges({ goals: [updated] }));
    await sync.syncNow();

    expect(await db.goals.get(original.id)).toMatchObject({ name: 'Headphones', savedPaise: 72_525, version: 4, synced: true });
  });
});

describe('savings contribution adjustment sync', () => {
  const goal = { id: 'goal-1', name: 'Headphones', targetPaise: 100_000, savedPaise: 62_525, deadline: null, version: 3 };

  it('persists an offline subtraction and uploads the corrected paise on reconnect', async () => {
    await db.goals.add({ ...goal, synced: true });
    await subtractFromGoal(goal.id, 2_525);
    server.push.mockImplementationOnce(() => { throw new TypeError('Network unavailable'); });
    await sync.syncNow();
    expect(sync.useSyncState.getState().phase).toBe('offline');

    db.close();
    await db.open();
    expect(await db.goals.get(goal.id)).toMatchObject({ ...goal, savedPaise: 60_000, synced: false });

    server.push.mockReturnValueOnce(emptyPush({ applied: [{ kind: 'goal', id: goal.id, version: 4 }] }));
    server.changes.mockReturnValueOnce(emptyChanges({
      goals: [{ ...goal, savedPaise: 60_000, version: 4, deletedAt: null, updatedAt: '2026-12-06T12:00:00.000Z' }],
    }));
    await sync.syncNow();

    expect(server.push.mock.lastCall?.[0].goals).toEqual([{
      id: goal.id, name: goal.name, targetPaise: goal.targetPaise, deadline: goal.deadline,
      savedPaise: 60_000, baseVersion: 3, deletedAt: null,
    }]);
    expect(await db.goals.get(goal.id)).toMatchObject({ ...goal, savedPaise: 60_000, version: 4, synced: true });
  });

  it('keeps an adjustment pending when an earlier write is acknowledged during the same clock tick', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-06T12:00:00.000Z'));
      await db.goals.add({ ...goal, synced: true });
      await addToGoal(goal.id, 1_000);

      server.push.mockImplementationOnce(async ({ goals }) => {
        expect(goals).toEqual([expect.objectContaining({ savedPaise: 63_525, baseVersion: 3 })]);
        expect(await subtractFromGoal(goal.id, 500)).toBe('applied');
        return emptyPush({ applied: [{ kind: 'goal', id: goal.id, version: 4 }] });
      }).mockImplementationOnce(({ goals }) => {
        expect(goals).toEqual([expect.objectContaining({ savedPaise: 63_025, baseVersion: 4 })]);
        return emptyPush({ applied: [{ kind: 'goal', id: goal.id, version: 5 }] });
      });
      await sync.syncNow();

      expect(server.push).toHaveBeenCalledTimes(2);
      expect(await db.goals.get(goal.id)).toMatchObject({ savedPaise: 63_025, version: 5, synced: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('accepts the authoritative total when another device has already advanced the goal version', async () => {
    await db.goals.add({ ...goal, synced: true });
    await subtractFromGoal(goal.id, 2_525);
    const newer = { ...goal, savedPaise: 65_525, version: 4, deletedAt: null, updatedAt: '2026-12-06T12:00:00.000Z' };
    server.push.mockReturnValueOnce(emptyPush({ conflicts: [{ kind: 'goal', id: goal.id, server: newer }] }));
    await sync.syncNow();

    expect(await db.goals.get(goal.id)).toMatchObject({ ...goal, savedPaise: 65_525, version: 4, synced: true });
  });
});
