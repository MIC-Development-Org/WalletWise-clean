import type { PrismaClient } from '@prisma/client';
import { cycleFor } from '@money-tracker/shared';
import type { Sender } from './push';

/** Each threshold fires once per cycle. If spending jumps past two at once, only the highest is announced. */
export const THRESHOLDS = [50, 80, 100] as const;

/** The server does not store a time zone per user yet, so cycles use India Standard Time like the apps do. */
const DEFAULT_TZ_OFFSET_MIN = -330;

const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

export interface AlertSummary {
  users: number;
  sent: number;
}

/**
 * Checks every user with a push target against their budgets and sends at most one alert per budget
 * per threshold per cycle. Safe to run as often as you like, or from two workers at once: the
 * AlertSent unique key means a threshold is claimed by exactly one run.
 */
export async function runBudgetAlerts(prisma: PrismaClient, send: Sender, now = new Date()): Promise<AlertSummary> {
  const shift = DEFAULT_TZ_OFFSET_MIN * 60_000;
  const users = await prisma.user.findMany({ where: { pushSubs: { some: {} } } });
  let sent = 0;

  for (const user of users) {
    const wall = new Date(now.getTime() - shift);
    const cycle = cycleFor(wall, user.cycleStartDay);
    const start = new Date(cycle.start.getTime() + shift);
    const end = new Date(cycle.end.getTime() + shift);

    const [categories, budgets, byCat, already] = await Promise.all([
      // Built-in categories have no owner, so look at both.
      prisma.category.findMany({ where: { OR: [{ userId: null }, { userId: user.id }] }, select: { id: true, name: true } }),
      prisma.budget.findMany({ where: { userId: user.id, deletedAt: null } }),
      prisma.transaction.groupBy({
        by: ['categoryId'],
        where: { userId: user.id, deletedAt: null, needsReview: false, type: 'EXPENSE', occurredAt: { gte: start, lt: end } },
        _sum: { amountPaise: true },
      }),
      prisma.alertSent.findMany({ where: { userId: user.id, cycleStart: start } }),
    ]);

    const spentByCat = new Map(byCat.map((r) => [r.categoryId, r._sum.amountPaise ?? 0]));
    const totalSpent = [...spentByCat.values()].reduce((a, b) => a + b, 0);

    // The overall budget falls back to the monthly allowance when there is no explicit row.
    const targets: { scope: string; label: string; limit: number; spent: number }[] = [];
    const overall = budgets.find((b) => b.categoryId === null);
    const overallLimit = overall?.limitPaise ?? user.allowancePaise;
    if (overallLimit > 0) targets.push({ scope: 'overall', label: 'your overall budget', limit: overallLimit, spent: totalSpent });
    for (const b of budgets) {
      if (b.categoryId === null || b.limitPaise <= 0) continue;
      const name = categories.find((c) => c.id === b.categoryId)?.name ?? 'a category';
      targets.push({ scope: b.categoryId, label: `your ${name} budget`, limit: b.limitPaise, spent: spentByCat.get(b.categoryId) ?? 0 });
    }

    for (const t of targets) {
      const pct = (t.spent * 100) / t.limit;
      const crossed = THRESHOLDS.filter((th) => pct >= th);
      const fresh = crossed.filter((th) => !already.some((a) => a.scope === t.scope && a.threshold === th));
      if (fresh.length === 0) continue;
      const top = Math.max(...fresh);

      const notice =
        top >= 100
          ? { title: 'Budget used up', body: `You have spent ${rupees(t.spent)} of ${rupees(t.limit)}, all of ${t.label}.`, url: '/app/budgets' }
          : { title: `${top}% of ${t.label} used`, body: `${rupees(t.spent)} spent of ${rupees(t.limit)}. ${rupees(t.limit - t.spent)} left this cycle.`, url: '/app/budgets' };

      // Claim first, send second. A second worker that loses the claim sends nothing.
      const claimed = await prisma.alertSent.createMany({
        data: fresh.map((threshold) => ({ userId: user.id, scope: t.scope, cycleStart: start, threshold })),
        skipDuplicates: true,
      });
      if (claimed.count === 0) continue;

      const delivered = await send(user.id, notice);
      if (delivered > 0) sent += 1;
      else await prisma.alertSent.deleteMany({ where: { userId: user.id, scope: t.scope, cycleStart: start, threshold: { in: fresh } } });
    }
  }
  return { users: users.length, sent };
}
