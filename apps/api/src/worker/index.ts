// Same rule as the API: the server runs in UTC and shifts by the user's offset.
process.env.TZ = 'UTC';

import { PrismaClient } from '@prisma/client';
import { gmailConfigFromEnv, realGoogle, syncAllGmail } from '../lib/gmail';
import { runBudgetAlerts } from './alerts';
import { vapidFromEnv, webPushSender } from './push';

const INTERVAL_MS = 15 * 60_000;
const once = process.argv.includes('--once');

const prisma = new PrismaClient();
const vapid = vapidFromEnv();
if (!vapid) console.warn('VAPID keys are not set, so budget alerts are checked but nothing is sent or recorded.');
const send = vapid ? webPushSender(prisma, vapid) : async () => 0;

const gmailCfg = gmailConfigFromEnv();
const google = gmailCfg ? realGoogle(gmailCfg) : null;

const log = (o: object) => process.stdout.write(`${JSON.stringify({ ...o, at: new Date().toISOString() })}\n`);

let passes = 0;
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const r = await runBudgetAlerts(prisma, send);
    log({ job: 'budget-alerts', ...r });
    // Every other pass, which is every 30 minutes. Gmail is free to call, so this costs nothing.
    if (gmailCfg && google && passes % 2 === 0) {
      const g = await syncAllGmail(prisma, google, gmailCfg);
      log({ job: 'gmail-sync', ...g });
    }
    passes += 1;
  } catch (err) {
    console.error('budget-alerts failed', err);
  } finally {
    running = false;
  }
}

await tick();
if (once) {
  await prisma.$disconnect();
} else {
  const timer = setInterval(() => void tick(), INTERVAL_MS);
  const stop = async () => {
    clearInterval(timer);
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
