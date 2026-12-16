import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { memoryMailer } from './lib/mailer';
import { hashToken } from './tokens';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const env = { NODE_ENV: 'test' as const, JWT_SECRET: 'x'.repeat(48), CORS_ORIGINS: 'http://localhost:5173' };
const OLD = 'correct-horse-battery';
const NEW = 'a-brand-new-password-1';

suite('password reset by email', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const mail = memoryMailer();

  beforeAll(async () => {
    execSync('npx --no-install prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
    prisma = new PrismaClient({ datasources: { db: { url } } });
    app = await buildApp(env, prisma, { authRateLimit: 10_000, globalRateLimit: 100_000, mailer: mail });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });
  beforeEach(async () => {
    await prisma.user.deleteMany();
    mail.sent.length = 0;
  });

  const post = (path: string, body: unknown) => app.inject({ method: 'POST', url: `/api/v1/auth${path}`, payload: body as object });

  async function signUp() {
    const email = `${randomUUID()}@example.com`;
    const r = await post('/register', { email, password: OLD, name: 'Asha' });
    expect(r.statusCode).toBe(201);
    return { email, refreshToken: r.json().refreshToken as string };
  }
  const tokenFrom = (text: string) => /#token=([A-Za-z0-9_-]+)/.exec(text)![1]!;

  it('answers the same for an unknown email and sends nothing', async () => {
    const known = await signUp();
    const a = await post('/forgot', { email: known.email });
    const b = await post('/forgot', { email: 'nobody@example.com' });
    expect(a.statusCode).toBe(204);
    expect(b.statusCode).toBe(204);
    expect(a.body).toBe(b.body);
    expect(mail.sent.map((m) => m.to)).toEqual([known.email]);
    expect(await prisma.passwordReset.count()).toBe(1);
  });

  it('emails a link that points at the reset page and stores only a hash of the token', async () => {
    const u = await signUp();
    await post('/forgot', { email: u.email });
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0]!;
    expect(m.subject).toBe('Reset your WalletWise password');
    expect(m.text).toContain('http://localhost:5173/reset-password#token=');
    expect(m.text).toContain('30 minutes');
    const token = tokenFrom(m.text);
    const row = await prisma.passwordReset.findFirstOrThrow();
    expect(row.tokenHash).toBe(hashToken(token));
    expect(row.tokenHash).not.toContain(token);
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
  });

  it('sets the new password, signs out every session and works only once', async () => {
    const u = await signUp();
    await post('/forgot', { email: u.email });
    const token = tokenFrom(mail.sent[0]!.text);

    const reset = await post('/reset', { token, password: NEW });
    expect(reset.statusCode).toBe(204);

    expect((await post('/login', { email: u.email, password: OLD })).statusCode).toBe(401);
    expect((await post('/login', { email: u.email, password: NEW })).statusCode).toBe(200);
    // The session from before the reset is dead.
    expect((await post('/refresh', { refreshToken: u.refreshToken })).statusCode).toBe(401);

    const again = await post('/reset', { token, password: 'another-password-123' });
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe('invalid_or_expired_token');
    expect((await post('/login', { email: u.email, password: NEW })).statusCode).toBe(200);

    // A second mail tells the owner the password changed.
    expect(mail.sent.map((m) => m.subject)).toEqual(['Reset your WalletWise password', 'Your WalletWise password was changed']);
  });

  it('rejects an expired link, a made up link and a weak password', async () => {
    const u = await signUp();
    await post('/forgot', { email: u.email });
    const token = tokenFrom(mail.sent[0]!.text);

    const weak = await post('/reset', { token, password: 'short' });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error).toBe('invalid_request');
    // A rejected password does not use the link up.
    await prisma.passwordReset.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const expired = await post('/reset', { token, password: NEW });
    expect(expired.statusCode).toBe(400);
    expect(expired.json().error).toBe('invalid_or_expired_token');
    const fake = await post('/reset', { token: 'x'.repeat(43), password: NEW });
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error).toBe('invalid_or_expired_token');
    expect((await post('/login', { email: u.email, password: OLD })).statusCode).toBe(200);
  });

  it('lets a newer link replace the older one', async () => {
    const u = await signUp();
    await post('/forgot', { email: u.email });
    const first = tokenFrom(mail.sent[0]!.text);
    // Move the first request back so the one minute gap has passed.
    await prisma.passwordReset.updateMany({ data: { createdAt: new Date(Date.now() - 2 * 60_000) } });
    await post('/forgot', { email: u.email });
    const second = tokenFrom(mail.sent[1]!.text);
    expect(second).not.toBe(first);

    expect((await post('/reset', { token: first, password: NEW })).statusCode).toBe(400);
    expect((await post('/reset', { token: second, password: NEW })).statusCode).toBe(204);
  });

  it('limits how many links one account can ask for, so an inbox cannot be flooded', async () => {
    const u = await signUp();
    await post('/forgot', { email: u.email });
    await post('/forgot', { email: u.email });
    expect(mail.sent).toHaveLength(1); // the second came within a minute

    for (let i = 0; i < 4; i++) {
      await prisma.passwordReset.updateMany({ data: { createdAt: new Date(Date.now() - (2 + i) * 60_000) } });
      await post('/forgot', { email: u.email });
    }
    expect(await prisma.passwordReset.count()).toBe(3);
    expect(mail.sent).toHaveLength(3);
  });

  it('does not leave a reset behind when an account is deleted', async () => {
    const u = await signUp();
    await post('/forgot', { email: u.email });
    await prisma.user.deleteMany({ where: { email: u.email } });
    expect(await prisma.passwordReset.count()).toBe(0);
  });

  it('survives a mail failure without telling the caller', async () => {
    const failing = await buildApp(env, prisma, { authRateLimit: 10_000, mailer: { send: async () => { throw new Error('ses down'); } } });
    const u = await signUp();
    const r = await failing.inject({ method: 'POST', url: '/api/v1/auth/forgot', payload: { email: u.email } });
    expect(r.statusCode).toBe(204);
    await failing.close();
  });
});
