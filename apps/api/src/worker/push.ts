import { createRequire } from 'node:module';
import type { PrismaClient } from '@prisma/client';

// web-push is a CommonJS package. Loading it with require works the same under Node, tsx and Vitest.
const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');

export interface Notice {
  title: string;
  body: string;
  /** Path the app opens when the notification is tapped. */
  url: string;
}

/** Sends a notice to every device a user registered. Returns how many deliveries worked. */
export type Sender = (userId: string, notice: Notice) => Promise<number>;

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function vapidFromEnv(env: NodeJS.ProcessEnv = process.env): VapidConfig | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: subject || 'mailto:admin@example.com' };
}

/**
 * Web Push sender. Dead subscriptions (the browser answers 404 or 410) are deleted so we stop trying.
 * Android (FCM) targets are skipped until Firebase is configured, and they do not count as delivered.
 */
export function webPushSender(prisma: PrismaClient, vapid: VapidConfig): Sender {
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  return async (userId, notice) => {
    const subs = await prisma.pushSubscription.findMany({ where: { userId, kind: 'webpush' } });
    let delivered = 0;
    for (const s of subs) {
      if (!s.endpoint || !s.p256dh || !s.auth) continue;
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(notice), { TTL: 60 * 60 * 24 });
        delivered += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
      }
    }
    return delivered;
  };
}
