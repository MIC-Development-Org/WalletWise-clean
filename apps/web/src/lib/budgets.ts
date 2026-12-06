import type { BudgetPeriod, LocalBudget } from './db';

export function budgetPeriodOf(budget: LocalBudget): BudgetPeriod {
  return budget.period ?? 'MONTHLY';
}

/** Previous clients dropped server periods on pull. Resolve those rows before pushing them. */
export function needsBudgetPeriod(budget: LocalBudget): boolean {
  return budget.period === undefined && (budget.version ?? 0) > 0;
}

/** Pick one stable budget per period and scope while keeping duplicate rows in storage. */
export function effectiveBudgets(budgets: LocalBudget[]): LocalBudget[] {
  const active = new Map<string, LocalBudget>();
  for (const budget of budgets) {
    if (budget.deletedAt) continue;
    const key = JSON.stringify([budgetPeriodOf(budget), budget.categoryId]);
    const current = active.get(key);
    if (!current) {
      active.set(key, budget);
      continue;
    }
    // Prefer a known period, then keep the same primary-key order as the old IndexedDB scan.
    const currentUnresolved = needsBudgetPeriod(current);
    const candidateUnresolved = needsBudgetPeriod(budget);
    const preferCandidate = currentUnresolved === candidateUnresolved ? budget.id < current.id : currentUnresolved;
    if (preferCandidate) active.set(key, budget);
  }
  return [...active.values()];
}
