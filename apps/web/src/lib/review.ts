import { compareTransactions } from '@money-tracker/shared';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from './categories';
import type { LocalTransaction } from './db';

export const reviewCategories = (type: LocalTransaction['type']) => type === 'INCOME' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

export function reviewCategory(type: LocalTransaction['type'], id: string): string {
  return reviewCategories(type).some((category) => category.id === id) ? id : type === 'INCOME' ? 'other-income' : 'other';
}

function evidence(t: LocalTransaction) {
  return { ...t, occurredAt: new Date(t.occurredAt), last4: t.last4 ?? null, refNo: t.refNo ?? null };
}

const merchantKey = (name: string | null) => name?.trim().replace(/\s+/g, ' ').toLowerCase();

/** A suggestion for an item already in Review. Never changes either transaction. */
export function suspectedDuplicate(t: LocalTransaction, transactions: readonly LocalTransaction[]): LocalTransaction | undefined {
  const input = evidence(t);
  if (t.deletedAt || !Number.isFinite(input.occurredAt.getTime())) return undefined;
  const merchant = merchantKey(t.merchant);
  let closest: LocalTransaction | undefined;
  let closestDistance = Infinity;
  for (const candidate of transactions) {
    if (candidate.id === t.id || candidate.deletedAt || candidate.needsReview || candidate.accountId !== t.accountId) continue;
    const other = evidence(candidate);
    const distance = Math.abs(input.occurredAt.getTime() - other.occurredAt.getTime());
    if (!Number.isFinite(distance)) continue;
    const verdict = compareTransactions(input, other);
    if (verdict === 'DUPLICATE') return candidate;
    if (verdict === 'DISTINCT' || distance >= closestDistance) continue;
    const otherMerchant = merchantKey(candidate.merchant);
    const sameMerchant = merchant && merchant === otherMerchant;
    const sameCardFromAnotherSource = t.source !== candidate.source && input.last4 && input.last4 === other.last4
      && !(merchant && otherMerchant && merchant !== otherMerchant);
    if (sameMerchant || sameCardFromAnotherSource) {
      closest = candidate;
      closestDistance = distance;
    }
  }
  return closest;
}
