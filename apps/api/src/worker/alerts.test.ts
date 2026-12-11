import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { seedReference } from '../seed';
import { runBudgetAlerts } from './alerts';
import type { Notice } from './push';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

// 12 noon IST on the 15th, so the cycle (starting on the 1st) is November 2026 in IST.
const NOW = new Date('2026-11-15T06:30:00.000Z');

suite('budget alerts', () => {
  let prisma: PrismaClient;
  const sent: { userId: string; notice: Notice }[] = [];
  let deliver = 1;
  const send = async (userId: string, notice: Notice) => {
    sent.push({ userId, notice });
    return deliver;
  };

  beforeAll(async () => {
    execSync('npx --no-install prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await seedReference(prisma);
  });
  afterAll(() => prisma?.$disconnect());
  beforeEach(async () => {
    await prisma.user.deleteMany();
    sent.length = 0;
    deliver = 1;
  });

  async function setup(allowancePaise: number, spendPaise: number[]) {
    const user = await prisma.user.create({
      data: { email: `${randomUUID()}@example.com`, name: 'T', passwordHash: 'x', allowancePaise, cycleStartDay: 1 },
    });
    const account = await prisma.account.create({ data: { userId: user.id, name: 'UPI', type: 'UPI' } });
    await prisma.pushSubscription.create({ data: { userId: user.id, kind: 'webpush', endpoint: `https://push.example/${randomUUID()}`, p256dh: 'k', auth: 'a' } });
    const spend = (paise: number, over: Record<string, unknown> = {}) =>
      prisma.transaction.create({
        data: { id: randomUUID(), userId: user.id, accountId: account.id, categoryId: 'canteen', type: 'EXPENSE', amountPaise: paise, occurredAt: new Date('2026-11-10T06:00:00.000Z'), ...over },
      });
    for (const p of spendPaise) await spend(p);
    return { user, spend };
  }

  it('sends nothing below 50 percent', async () => {
    await setup(100_000, [40_000]);
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent).toHaveLength(0);
  });

  it('sends one alert at 50 percent and stays quiet when run again', async () => {
    await setup(100_000, [55_000]);
    await runBudgetAlerts(prisma, send, NOW);
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.notice.title).toContain('50%');
  });

  it('announces only the highest threshold when spending jumps past two', async () => {
    await setup(100_000, [85_000]);
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.notice.title).toContain('80%');
    // The 50 percent alert is not sent late afterwards.
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent).toHaveLength(1);
  });

  it('fires again at 100 percent, then stops', async () => {
    const { spend } = await setup(100_000, [55_000]);
    await runBudgetAlerts(prisma, send, NOW);
    await spend(50_000);
    await runBudgetAlerts(prisma, send, NOW);
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent.map((s) => s.notice.title)).toEqual(['50% of your overall budget used', 'Budget used up']);
  });

  it('ignores deleted entries and entries waiting for review', async () => {
    const { spend } = await setup(100_000, []);
    await spend(90_000, { deletedAt: new Date() });
    await spend(90_000, { needsReview: true });
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent).toHaveLength(0);
  });

  it('does not record the alert when nothing could be delivered, so it retries', async () => {
    await setup(100_000, [60_000]);
    deliver = 0;
    await runBudgetAlerts(prisma, send, NOW);
    expect(await prisma.alertSent.count()).toBe(0);
    deliver = 1;
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent.filter((s) => s.notice.title.includes('50%'))).toHaveLength(2);
    expect(await prisma.alertSent.count()).toBe(1);
  });

  it('alerts on a category budget separately from the overall one', async () => {
    const { user } = await setup(1_000_000, [90_000]);
    await prisma.budget.create({ data: { userId: user.id, categoryId: 'canteen', limitPaise: 100_000 } });
    await runBudgetAlerts(prisma, send, NOW);
    expect(sent.map((s) => s.notice.title)).toEqual(['80% of your Canteen budget used']);
  });

  it('starts fresh in a new cycle', async () => {
    await setup(100_000, [60_000]);
    await runBudgetAlerts(prisma, send, NOW);
    const nextCycle = new Date('2026-12-02T06:30:00.000Z');
    await runBudgetAlerts(prisma, send, nextCycle); // nothing spent yet in December
    expect(sent).toHaveLength(1);
  });
});
