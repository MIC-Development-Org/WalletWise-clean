import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatPaise, goalBody, paise } from '@money-tracker/shared';
import { budgetPeriodOf, effectiveBudgets, needsBudgetPeriod } from './budgets';
import { db, loadSettings, saveLocalSettings, wipeLocal, type AccountId, type BudgetPeriod, type LocalGoal, type LocalTransaction, type Settings } from './db';
import { category } from './categories';
import { sampleBudgets, sampleGoals, sampleTransactions } from './sample';
import { buildSnapshot, type Snapshot } from './snapshot';
import { goalDeadlineError, goalDetailsSchema } from './goals';
import { reviewCategory } from './review';
import { requestSync } from './sync';

/** Re-renders every minute so "today" rolls over at midnight without a reload. */
function useNow(everyMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function useSettings(): Settings | undefined {
  return useLiveQuery(loadSettings, []);
}

export function useSnapshot(): Snapshot | undefined {
  const now = useNow();
  const minute = Math.floor(now.getTime() / 60_000);
  return useLiveQuery(async () => {
    const [settings, transactions, budgets, goals] = await Promise.all([
      loadSettings(),
      db.transactions.toArray(),
      db.budgets.toArray(),
      db.goals.toArray(),
    ]);
    // Deleted rows stay until the server has heard about them, but never show up.
    return buildSnapshot({ now: new Date(), settings, transactions, budgets, goals });
  }, [minute]);
}

const uuid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
/** A local edit: unsynced, remembers when, and asks for a sync soon. */
const dirty = () => {
  requestSync();
  return { synced: false, modifiedAt: stamp() } as const;
};

export interface NewTransaction {
  type: 'EXPENSE' | 'INCOME';
  amountPaise: number;
  categoryId: string;
  accountId: AccountId;
  occurredAt: Date;
  note: string;
  merchant?: string | null;
}

export async function addTransaction(input: NewTransaction): Promise<string> {
  const id = uuid();
  await db.transactions.add({
    id,
    type: input.type,
    amountPaise: input.amountPaise,
    categoryId: input.categoryId,
    accountId: input.accountId,
    occurredAt: input.occurredAt.toISOString(),
    note: input.note.trim().slice(0, 140),
    merchant: input.merchant ?? null,
    source: 'MANUAL',
    version: 0,
    ...dirty(),
  });
  return id;
}

function nextModifiedAt(previousAt: string | undefined): string {
  const now = Date.now();
  const previous = Date.parse(previousAt ?? '');
  return new Date(previous >= now ? previous + 1 : now).toISOString();
}

/**
 * Marks an existing row as a local edit. Every write gets a marker later than the row's last one, even
 * within the same millisecond, so an in-flight push cannot acknowledge a later write. Use it for every
 * update to a transaction, budget or goal that is already stored.
 */
function dirtyAfter(row: { modifiedAt?: string }) {
  return { synced: false, modifiedAt: nextModifiedAt(row.modifiedAt) } as const;
}

type TransactionEdit = Pick<LocalTransaction, 'deletedAt' | 'needsReview' | 'categoryId'>;
/**
 * Saves transactions read from bank SMS. A reference number that is already on this device is the same
 * payment, so it is skipped. Close matches without a reference are kept and flagged by the server on sync.
 */
export async function addSmsTransactions(items: { type: 'EXPENSE' | 'INCOME'; amountPaise: number; merchant: string | null; refNo: string | null; last4: string | null; occurredAt: string }[]): Promise<number> {
  let added = 0;
  for (const p of items) {
    if (p.refNo && (await db.transactions.filter((t) => t.refNo === p.refNo && !t.deletedAt).first())) continue;
    await db.transactions.add({
      id: uuid(),
      type: p.type,
      amountPaise: p.amountPaise,
      categoryId: p.type === 'INCOME' ? 'other-income' : 'other',
      accountId: 'bank',
      occurredAt: p.occurredAt,
      note: '',
      merchant: p.merchant,
      source: 'SMS',
      refNo: p.refNo,
      last4: p.last4,
      version: 0,
      ...dirty(),
    });
    added += 1;
  }
  return added;
}

async function editTransaction(id: string, edit: (row: LocalTransaction) => Partial<TransactionEdit> | undefined) {
  const updated = await db.transaction('rw', db.transactions, async () => {
    const row = await db.transactions.get(id);
    const patch = row && edit(row);
    if (!row || !patch) return 0;
    return db.transactions.update(id, { ...patch, syncError: null, ...dirtyAfter(row) });
  });
  if (updated) requestSync();
  return updated;
}

export const deleteTransaction = (id: string) => editTransaction(id, (row) => row.deletedAt ? undefined : { deletedAt: stamp() });

export const restoreTransaction = (id: string) => editTransaction(id, (row) => row.deletedAt ? { deletedAt: null } : undefined);

export const acceptReview = (id: string, categoryId?: string) => editTransaction(id, (row) =>
  row.deletedAt || !row.needsReview ? undefined : { needsReview: false, categoryId: reviewCategory(row.type, categoryId ?? row.categoryId) },
);

export async function setBudget(categoryId: string | null, limitPaise: number, period: BudgetPeriod = 'MONTHLY') {
  await db.transaction('rw', db.budgets, async () => {
    const existing = effectiveBudgets(await db.budgets.toArray()).find(
      (budget) => budget.categoryId === categoryId && budgetPeriodOf(budget) === period,
    );
    if (existing) {
      await db.budgets.update(existing.id, { limitPaise, ...dirtyAfter(existing) });
    } else {
      await db.budgets.add({ id: uuid(), categoryId, period, limitPaise, version: 0, synced: false, modifiedAt: stamp() });
    }
  });
  requestSync();
}

export async function removeBudget(id: string) {
  const updated = await db.transaction('rw', db.budgets, async () => {
    const budget = await db.budgets.get(id);
    if (!budget || budget.deletedAt) return 0;
    return db.budgets.update(id, { deletedAt: stamp(), ...dirtyAfter(budget) });
  });
  if (updated) requestSync();
  return updated;
}

export const addGoal = (name: string, targetPaise: number, deadline: string | null) =>
  db.goals.add({ id: uuid(), name: name.trim().slice(0, 60), targetPaise, savedPaise: 0, deadline, version: 0, ...dirty() });

export async function editGoal(id: string, details: Pick<LocalGoal, 'name' | 'targetPaise' | 'deadline'>): Promise<boolean> {
  const fields = goalDetailsSchema.parse(details);
  const result = await db.transaction('rw', db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.deletedAt) return 'unavailable';
    const deadlineError = goalDeadlineError(fields.deadline, goal.deadline, new Date());
    if (deadlineError) throw new Error(deadlineError);
    if (goal.name === fields.name && goal.targetPaise === fields.targetPaise && goal.deadline === fields.deadline) return 'unchanged';

    await db.goals.update(id, { ...fields, ...dirtyAfter(goal) });
    return 'updated';
  });
  if (result === 'updated') requestSync();
  return result !== 'unavailable';
}

export type GoalAdjustmentResult = 'applied' | 'invalid_amount' | 'unavailable' | 'insufficient_savings' | 'limit_exceeded';

async function adjustGoalSavings(id: string, amountPaise: number, direction: 'add' | 'subtract'): Promise<GoalAdjustmentResult> {
  if (!paise.safeParse(amountPaise).success) return 'invalid_amount';

  const result = await db.transaction('rw', db.goals, async () => {
    const goal = await db.goals.get(id);
    if (!goal || goal.deletedAt) return 'unavailable';
    const savedPaise = direction === 'add' ? goal.savedPaise + amountPaise : goal.savedPaise - amountPaise;
    if (savedPaise < 0) return 'insufficient_savings';
    if (!goalBody.shape.savedPaise.safeParse(savedPaise).success) return 'limit_exceeded';

    await db.goals.update(id, { savedPaise, ...dirtyAfter(goal) });
    return 'applied';
  });
  if (result === 'applied') requestSync();
  return result;
}

export const addToGoal = (id: string, amountPaise: number) => adjustGoalSavings(id, amountPaise, 'add');
export const subtractFromGoal = (id: string, amountPaise: number) => adjustGoalSavings(id, amountPaise, 'subtract');

export async function removeGoal(id: string) {
  const updated = await db.goals.where('id').equals(id).filter((goal) => !goal.deletedAt).modify((goal) => {
    Object.assign(goal, { deletedAt: stamp(), ...dirtyAfter(goal) });
  });
  if (updated) requestSync();
  return updated;
}

export const PROFILE_NAME_LIMIT = 40;

export function profileNameError(value: string): string {
  const name = value.trim();
  if (!name) return 'Enter your name.';
  if (name.length > PROFILE_NAME_LIMIT) return `Use ${PROFILE_NAME_LIMIT} characters or fewer.`;
  return '';
}

function checkedProfileName(value: string): string {
  const error = profileNameError(value);
  if (error) throw new Error(error);
  return value.trim();
}

export async function completeOnboarding(s: Pick<Settings, 'name' | 'allowancePaise' | 'cycleStartDay'>) {
  await saveLocalSettings({ ...s, name: checkedProfileName(s.name), onboarded: true });
  await setBudget(null, s.allowancePaise);
}

export async function updateAllowance(s: Pick<Settings, 'allowancePaise' | 'cycleStartDay'>) {
  await saveLocalSettings(s);
  await setBudget(null, s.allowancePaise);
}

/** Omit fields that did not change. A null photo removes it. */
export async function updateProfile({ name, photo }: Partial<Pick<Settings, 'name' | 'photo'>>) {
  if (name === undefined && photo === undefined) return;
  await saveLocalSettings({
    ...(name !== undefined && { name: checkedProfileName(name) }),
    ...(photo !== undefined && { photo }),
  });
  requestSync();
}

/** Adds a month of example spending to the user's own cycle. Their allowance and cycle day are kept. */
export async function loadSample() {
  const now = new Date();
  const settings = await loadSettings();
  const allowance = settings.allowancePaise || 800000;
  await db.transaction('rw', db.transactions, db.budgets, db.goals, async () => {
    await db.transactions.bulkAdd(sampleTransactions(now, uuid, settings.cycleStartDay).map((t) => ({ ...t, version: 0, modifiedAt: stamp(), synced: false })));
    // Replace monthly budgets only. A legacy server row might still have an unknown period.
    const budgets = await db.budgets.toArray();
    const unresolvedScopes = new Set(budgets.filter((b) => !b.deletedAt && needsBudgetPeriod(b)).map((b) => b.categoryId));
    for (const b of budgets) {
      if (!b.deletedAt && budgetPeriodOf(b) === 'MONTHLY' && !unresolvedScopes.has(b.categoryId)) {
        await db.budgets.update(b.id, { deletedAt: stamp(), ...dirtyAfter(b) });
      }
    }
    await db.budgets.bulkAdd(
      sampleBudgets(uuid, allowance)
        .filter((b) => !unresolvedScopes.has(b.categoryId))
        .map((b) => ({ ...b, period: 'MONTHLY', version: 0, modifiedAt: stamp(), synced: false })),
    );
    await db.goals.bulkAdd(sampleGoals(uuid).map((g) => ({ ...g, version: 0, modifiedAt: stamp(), synced: false })));
  });
  if (!settings.allowancePaise) {
    await saveLocalSettings({ allowancePaise: allowance });
  }
  requestSync();
}

export const eraseAll = wipeLocal;

/** Spreadsheet formulas in user text must never run when the file is opened. */
function csvCell(value: string): string {
  const safe = /^[\s\p{Cf}]*[=+\-@\t\r\n＝＋－＠]/u.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function exportCsv(): Promise<string> {
  const rows = (await db.transactions.orderBy('occurredAt').toArray()).filter((t) => !t.deletedAt);
  const head = ['Date', 'Type', 'Amount (INR)', 'Category', 'Account', 'Merchant', 'Note', 'Source', 'Needs review'];
  const lines = rows.map((t: LocalTransaction) =>
    [
      t.occurredAt,
      t.type,
      formatPaise(t.amountPaise).replace(/[₹,]/g, ''),
      category(t.categoryId).name,
      t.accountId,
      t.merchant ?? '',
      t.note,
      t.source,
      t.needsReview ? 'yes' : 'no',
    ]
      .map((c) => csvCell(String(c)))
      .join(','),
  );
  return [head.map(csvCell).join(','), ...lines].join('\n');
}
