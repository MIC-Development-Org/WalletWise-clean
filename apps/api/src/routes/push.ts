import type { FastifyPluginAsync } from 'fastify';
import { pushSubscribeBody, pushUnsubscribeBody } from '@money-tracker/shared';
import { requireAuth } from '../lib/guard';

export const pushRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('onRequest', requireAuth(app));

  /** The public half of the VAPID key. Browsers need it to subscribe. It is not a secret. */
  app.get('/key', async (_req, reply) => {
    const key = process.env.VAPID_PUBLIC_KEY;
    if (!key) return reply.status(404).send({ error: 'push_not_configured' });
    return { publicKey: key };
  });

  /** Register a browser (Web Push) or Android (FCM) target. Safe to call again with the same endpoint. */
  app.post('/subscribe', async (req, reply) => {
    const userId = req.user.sub;
    const body = pushSubscribeBody.parse(req.body);
    if (body.kind === 'webpush') {
      await app.prisma.pushSubscription.upsert({
        where: { endpoint: body.endpoint },
        create: { userId, kind: 'webpush', endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth },
        update: { userId, p256dh: body.keys.p256dh, auth: body.keys.auth },
      });
    } else {
      await app.prisma.pushSubscription.upsert({
        where: { token: body.token },
        create: { userId, kind: 'fcm', token: body.token },
        update: { userId },
      });
    }
    return reply.status(204).send();
  });

  /** Stop sending to one browser. Only the owner can remove their own subscription. */
  app.post('/unsubscribe', async (req, reply) => {
    const { endpoint } = pushUnsubscribeBody.parse(req.body);
    await app.prisma.pushSubscription.deleteMany({ where: { userId: req.user.sub, endpoint } });
    return reply.status(204).send();
  });
};
