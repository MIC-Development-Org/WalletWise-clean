import { execSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { signState } from './lib/crypto';
import { InvalidGrantError, entryId, type GmailConfig, type GoogleApi, type MailMessage } from './lib/gmail';
import { seedReference } from './seed';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const env = { NODE_ENV: 'test' as const, JWT_SECRET: 'x'.repeat(48), CORS_ORIGINS: 'http://localhost:5173' };
const config: GmailConfig = {
  clientId: 'client-id',
  clientSecret: 'secret',
  redirectUri: 'https://api.example.com/api/v1/gmail/callback',
  tokenKey: randomBytes(32).toString('base64'),
  webAppUrl: 'https://app.example.com',
};

suite('gmail sync', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let mail: MailMessage[] = [];
  let grantOk = true;
  const revoked: string[] = [];

  const google: GoogleApi = {
    authUrl: (state) => `https://accounts.google.com/auth?state=${encodeURIComponent(state)}`,
    exchangeCode: async (code) => {
      if (code !== 'good-code') throw new Error('bad code');
      return { refreshToken: 'refresh-token-value', accessToken: 'access' };
    },
    accessToken: async () => {
      if (!grantOk) throw new InvalidGrantError('invalid_grant');
      return 'access';
    },
    profileEmail: async () => 'student@gmail.com',
    listIds: async () => mail.map((m) => m.id),
    getMessage: async (_t, id) => mail.find((m) => m.id === id)!,
    revoke: async (t) => {
      revoked.push(t);
    },
  };

  beforeAll(async () => {
    execSync('npx --no-install prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await seedReference(prisma);
    app = await buildApp(env, prisma, { authRateLimit: 10_000, globalRateLimit: 100_000, gmail: { config, google } });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });
  beforeEach(async () => {
    await prisma.user.deleteMany();
    mail = [];
    grantOk = true;
    revoked.length = 0;
  });

  async function signUp() {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: `${randomUUID()}@example.com`, password: 'correct-horse-battery', name: 'T' } });
    const token = r.json().accessToken as string;
    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` } });
    return { token, id: me.json().id as string };
  }
  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, token?: string) =>
    app.inject({ method, url: `/api/v1/gmail${path}`, headers: token ? { authorization: `Bearer ${token}` } : {} });

  const connect = async (u: { id: string }) => {
    const state = signState(u.id, env.JWT_SECRET);
    return app.inject({ method: 'GET', url: `/api/v1/gmail/callback?code=good-code&state=${encodeURIComponent(state)}` });
  };
  const alert = (id: string, body: string, subject = 'Transaction alert'): MailMessage => ({ id, internalDate: Date.now() - 3600_000, subject, body });

  it('needs a signed in user, and reports when Google is not configured', async () => {
    expect((await call('GET', '/status')).statusCode).toBe(401);
    const bare = await buildApp(env, prisma, { gmail: { config: null, google: null } });
    const u = await bare.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: `${randomUUID()}@example.com`, password: 'correct-horse-battery', name: 'T' } });
    const headers = { authorization: `Bearer ${u.json().accessToken}` };
    expect((await bare.inject({ method: 'GET', url: '/api/v1/gmail/status', headers })).json().configured).toBe(false);
    expect((await bare.inject({ method: 'POST', url: '/api/v1/gmail/connect', headers })).statusCode).toBe(503);
    await bare.close();
  });

  it('hands out a Google address that carries a signed state', async () => {
    const u = await signUp();
    const r = await call('POST', '/connect', u.token);
    expect(r.statusCode).toBe(200);
    expect(r.json().url).toContain('accounts.google.com');
  });

  it('connects, stores the token encrypted and imports bank alerts', async () => {
    const u = await signUp();
    mail = [alert('m1', 'Rs. 450.00 was spent on your card ending 1234 at ZOMATO. Ref No: 998877665544.'), alert('m2', 'Your OTP is 123456', 'OTP')];
    const cb = await connect(u);
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe('https://app.example.com/app/more?gmail=connected');

    const row = await prisma.gmailConnection.findUniqueOrThrow({ where: { userId: u.id } });
    expect(row.email).toBe('student@gmail.com');
    expect(row.refreshTokenEnc).not.toContain('refresh-token-value');

    const txns = await prisma.transaction.findMany({ where: { userId: u.id } });
    expect(txns).toHaveLength(1);
    expect(txns[0]).toMatchObject({ amountPaise: 45000, source: 'EMAIL', refNo: '998877665544', last4: '1234', needsReview: false });
    const status = (await call('GET', '/status', u.token)).json();
    expect(status).toMatchObject({ connected: true, email: 'student@gmail.com', lastAdded: 1, needsReconnect: false });
  });

  it('is safe to run again and never doubles an entry', async () => {
    const u = await signUp();
    mail = [alert('m1', 'Rs. 99.00 spent at NETFLIX on your card ending 4444.')];
    await connect(u);
    await call('POST', '/sync', u.token);
    await call('POST', '/sync', u.token);
    expect(await prisma.transaction.count({ where: { userId: u.id } })).toBe(1);
    expect((await prisma.transaction.findFirstOrThrow({ where: { userId: u.id } })).id).toBe(entryId(u.id, 'm1'));
  });

  it('flags a close match from another source instead of merging it', async () => {
    const u = await signUp();
    const account = await prisma.account.findFirstOrThrow({ where: { userId: u.id, type: 'BANK' } });
    const at = new Date(Date.now() - 3600_000);
    await prisma.transaction.create({ data: { id: randomUUID(), userId: u.id, accountId: account.id, type: 'EXPENSE', amountPaise: 20000, occurredAt: at, source: 'MANUAL' } });
    mail = [{ id: 'm9', internalDate: at.getTime() + 60_000, subject: 'Alert', body: 'Rs. 200.00 was spent at CAFE on your card ending 1111.' }];
    await connect(u);
    const rows = await prisma.transaction.findMany({ where: { userId: u.id } });
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.source === 'EMAIL')?.needsReview).toBe(true);
  });

  it('sends unclear mail to review rather than guessing', async () => {
    const u = await signUp();
    mail = [alert('m5', 'Rs 500 debited, and a refund of Rs 500 credited to your account.')];
    await connect(u);
    expect((await prisma.transaction.findFirstOrThrow({ where: { userId: u.id } })).needsReview).toBe(true);
  });

  it('asks the user to reconnect when Google rejects the token', async () => {
    const u = await signUp();
    await connect(u);
    grantOk = false;
    const r = await call('POST', '/sync', u.token);
    expect(r.json().needsReconnect).toBe(true);
    expect((await call('GET', '/status', u.token)).json().needsReconnect).toBe(true);
  });

  it('rejects a callback with a forged or expired state', async () => {
    const u = await signUp();
    const forged = await app.inject({ method: 'GET', url: `/api/v1/gmail/callback?code=good-code&state=${u.id}.9999999999999.forged` });
    expect(forged.headers.location).toContain('gmail=error');
    const expired = signState(u.id, env.JWT_SECRET, 10 * 60_000, Date.now() - 20 * 60_000);
    const old = await app.inject({ method: 'GET', url: `/api/v1/gmail/callback?code=good-code&state=${encodeURIComponent(expired)}` });
    expect(old.headers.location).toContain('gmail=error');
    const cancelled = await app.inject({ method: 'GET', url: '/api/v1/gmail/callback?error=access_denied' });
    expect(cancelled.headers.location).toContain('gmail=cancelled');
    expect(await prisma.gmailConnection.count()).toBe(0);
  });

  it('disconnects, revokes the token and keeps entries already saved', async () => {
    const u = await signUp();
    mail = [alert('m1', 'Rs. 75.00 was spent at CANTEEN on your card ending 2222.')];
    await connect(u);
    expect((await call('DELETE', '', u.token)).statusCode).toBe(204);
    expect(revoked).toEqual(['refresh-token-value']);
    expect(await prisma.gmailConnection.count()).toBe(0);
    expect(await prisma.transaction.count({ where: { userId: u.id } })).toBe(1);
  });
});
