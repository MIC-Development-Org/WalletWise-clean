import type { FastifyPluginAsync } from 'fastify';
import { hash, verify } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';
import { forgotPasswordBody, loginBody, refreshBody, registerBody, resetPasswordBody } from '@money-tracker/shared';
import type { Mailer } from '../lib/mailer';
import { REFRESH_TTL_MS, hashToken, newRefreshToken } from '../tokens';

/** How long a reset link works, and how often one can be asked for (per account, so nobody can flood an inbox). */
const RESET_TTL_MS = 30 * 60_000;
const RESET_MIN_GAP_MS = 60_000;
const RESET_MAX_PER_HOUR = 3;

// Verified against when the email is unknown, so login time does not reveal which emails exist.
const DUMMY_HASH = await hash('timing-equaliser-not-a-real-password');

export const authRoutes: FastifyPluginAsync<{ max?: number; mailer?: Mailer | null; webAppUrl?: string }> = async (app, opts) => {
  const strict = { config: { rateLimit: { max: opts.max ?? 10, timeWindow: '1 minute' } } };

  async function issueTokens(userId: string) {
    const { token, hash: tokenHash } = newRefreshToken();
    await app.prisma.refreshToken.create({
      data: { userId, tokenHash, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
    });
    return { accessToken: app.jwt.sign({ sub: userId }), refreshToken: token };
  }

  app.post('/register', strict, async (req, reply) => {
    const body = registerBody.parse(req.body);
    const passwordHash = await hash(body.password);
    try {
      const user = await app.prisma.user.create({
        data: {
          email: body.email,
          name: body.name,
          passwordHash,
          // One account per way students actually pay, so a capture can name where the money moved.
          accounts: {
            create: [
              { name: 'Cash', type: 'CASH' },
              { name: 'UPI', type: 'UPI' },
              { name: 'Bank', type: 'BANK' },
              { name: 'Wallet', type: 'WALLET' },
            ],
          },
        },
      });
      return reply.status(201).send(await issueTokens(user.id));
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        return reply.status(409).send({ error: 'email_taken' });
      }
      throw e;
    }
  });

  app.post('/login', strict, async (req, reply) => {
    const body = loginBody.parse(req.body);
    const user = await app.prisma.user.findUnique({ where: { email: body.email } });
    const ok = await verify(user?.passwordHash ?? DUMMY_HASH, body.password).catch(() => false);
    if (!user || !ok) return reply.status(401).send({ error: 'invalid_credentials' });
    return issueTokens(user.id);
  });

  app.post('/refresh', strict, async (req, reply) => {
    const { refreshToken } = refreshBody.parse(req.body);
    const row = await app.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
    });
    if (!row || row.expiresAt < new Date()) {
      return reply.status(401).send({ error: 'invalid_token' });
    }
    if (row.revokedAt) {
      // A rotated token was used again: assume theft and end every session.
      await app.prisma.refreshToken.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return reply.status(401).send({ error: 'invalid_token' });
    }
    await app.prisma.refreshToken.update({
      where: { id: row.id },
      data: { revokedAt: new Date() },
    });
    return issueTokens(row.userId);
  });

  app.post('/logout', strict, async (req, reply) => {
    const { refreshToken } = refreshBody.parse(req.body);
    await app.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return reply.status(204).send();
  });

  /** Sends mail without making the answer wait for it, and without letting a mail failure show to the caller. */
  function sendInBackground(to: string, subject: string, text: string) {
    if (!opts.mailer) {
      app.log.warn('Password reset mail is not configured, so nothing was sent');
      return;
    }
    opts.mailer.send({ to, subject, text }).catch((err: unknown) => app.log.error({ err: err instanceof Error ? err.message : 'unknown' }, 'could not send mail'));
  }

  /**
   * Always answers 204, whether or not the email has an account, so this cannot be used to find out who is
   * registered. The link is sent by email only. It works once, for 30 minutes, and only its hash is stored.
   */
  app.post('/forgot', strict, async (req, reply) => {
    const { email } = forgotPasswordBody.parse(req.body);
    const user = await app.prisma.user.findUnique({ where: { email } });
    if (user) {
      const now = Date.now();
      const recent = await app.prisma.passwordReset.findMany({
        where: { userId: user.id, createdAt: { gte: new Date(now - 60 * 60_000) } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      const tooSoon = recent[0] && now - recent[0].createdAt.getTime() < RESET_MIN_GAP_MS;
      if (!tooSoon && recent.length < RESET_MAX_PER_HOUR) {
        const token = randomBytes(32).toString('base64url');
        await app.prisma.$transaction([
          // A newer link replaces any older one that was not used.
          app.prisma.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date(now) } }),
          app.prisma.passwordReset.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(now + RESET_TTL_MS) } }),
        ]);
        const base = (opts.webAppUrl ?? 'http://localhost:5173').replace(/\/$/, '');
        sendInBackground(
          user.email,
          'Reset your WalletWise password',
          `Hi ${user.name},\n\nSomeone asked to reset the password for your WalletWise account. To choose a new one, open this link within 30 minutes:\n\n${base}/reset-password#token=${token}\n\nIf this was not you, ignore this email. Your password has not changed.\n\nTeam G, WalletWise\n`,
        );
      }
    }
    return reply.status(204).send();
  });

  /**
   * Sets a new password from an emailed link. The link is claimed first, in one step, so two requests cannot
   * both use it. Every session is signed out afterwards, because whoever had the old password may still be in.
   */
  app.post('/reset', strict, async (req, reply) => {
    const { token, password } = resetPasswordBody.parse(req.body);
    const invalid = () => reply.status(400).send({ error: 'invalid_or_expired_token' });

    const row = await app.prisma.passwordReset.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!row || row.usedAt || row.expiresAt <= new Date()) return invalid();

    const passwordHash = await hash(password);
    const claimed = await app.prisma.passwordReset.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return invalid();

    await app.prisma.$transaction([
      app.prisma.user.update({ where: { id: row.userId }, data: { passwordHash } }),
      app.prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
      app.prisma.passwordReset.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: new Date() } }),
    ]);
    sendInBackground(
      row.user.email,
      'Your WalletWise password was changed',
      `Hi ${row.user.name},\n\nThe password for your WalletWise account was just changed, and every device was signed out.\n\nIf you did this, there is nothing more to do. If you did not, reset your password again from the sign in page right away.\n\nTeam G, WalletWise\n`,
    );
    return reply.status(204).send();
  });
};
