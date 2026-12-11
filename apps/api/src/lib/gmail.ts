import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { gmailQuery, parseBankEmail, type ParsedEmail } from '@money-tracker/shared';
import { decrypt, encrypt } from './crypto';
import { upsertTransaction } from './sync';

/**
 * Read only Gmail access for bank alert emails. This is a Web application OAuth client: the user signs in
 * on Google's page in a browser and Google sends them back to our API. No Android client, no service account.
 * The only scope is gmail.readonly, which Google calls restricted. While the app is in testing mode only
 * listed test users can connect, and refresh tokens last 7 days, so a reconnect prompt is expected.
 */
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

export interface GmailConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** 32 bytes in base64. Encrypts refresh tokens before they are stored. */
  tokenKey: string;
  /** Where the browser lands after connecting. */
  webAppUrl: string;
}

export function gmailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GmailConfig | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REDIRECT_URI: redirectUri, TOKEN_ENC_KEY: tokenKey, WEB_APP_URL: webAppUrl } = env;
  if (!clientId || !clientSecret || !redirectUri || !tokenKey) return null;
  return { clientId, clientSecret, redirectUri, tokenKey, webAppUrl: (webAppUrl ?? 'http://localhost:5173').replace(/\/$/, '') };
}

export interface MailMessage {
  id: string;
  /** Milliseconds since epoch, as Gmail reports it. */
  internalDate: number;
  subject: string;
  body: string;
}

export class InvalidGrantError extends Error {}

/** Everything the code needs from Google, so tests can swap in a fake. */
export interface GoogleApi {
  authUrl(state: string): string;
  exchangeCode(code: string): Promise<{ refreshToken: string; accessToken: string }>;
  accessToken(refreshToken: string): Promise<string>;
  profileEmail(accessToken: string): Promise<string>;
  listIds(accessToken: string, query: string, max: number): Promise<string[]>;
  getMessage(accessToken: string, id: string): Promise<MailMessage>;
  revoke(token: string): Promise<void>;
}

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };

function decodePart(data: string | undefined): string {
  return data ? Buffer.from(data, 'base64url').toString('utf8') : '';
}

/** Prefers the plain text part and falls back to HTML. The result is parsed and thrown away, never stored. */
export function bodyOf(part: Part | undefined): string {
  if (!part) return '';
  const found: { plain: string; html: string } = { plain: '', html: '' };
  const walk = (p: Part) => {
    if (p.mimeType === 'text/plain' && !found.plain) found.plain = decodePart(p.body?.data);
    else if (p.mimeType === 'text/html' && !found.html) found.html = decodePart(p.body?.data);
    p.parts?.forEach(walk);
  };
  walk(part);
  return found.plain || found.html || decodePart(part.body?.data);
}

export function realGoogle(cfg: GmailConfig, fetchFn: typeof fetch = fetch): GoogleApi {
  const json = async <T>(res: Response): Promise<T> => {
    const body = (await res.json().catch(() => ({}))) as { error?: string | { message?: string } };
    if (!res.ok) {
      if (body.error === 'invalid_grant') throw new InvalidGrantError('invalid_grant');
      throw new Error(`google_${res.status}`);
    }
    return body as T;
  };
  const token = (params: Record<string, string>) =>
    fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
    });
  const auth = (accessToken: string) => ({ Authorization: `Bearer ${accessToken}` });

  return {
    authUrl: (state) =>
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        response_type: 'code',
        scope: GMAIL_SCOPE,
        // offline gives a refresh token, and consent makes Google return one even on a repeat connect.
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        state,
      }).toString(),
    async exchangeCode(code) {
      const r = await json<{ refresh_token?: string; access_token: string }>(await token({ code, grant_type: 'authorization_code', redirect_uri: cfg.redirectUri }));
      if (!r.refresh_token) throw new Error('no_refresh_token');
      return { refreshToken: r.refresh_token, accessToken: r.access_token };
    },
    async accessToken(refreshToken) {
      return (await json<{ access_token: string }>(await token({ refresh_token: refreshToken, grant_type: 'refresh_token' }))).access_token;
    },
    async profileEmail(accessToken) {
      return (await json<{ emailAddress: string }>(await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: auth(accessToken) }))).emailAddress;
    },
    async listIds(accessToken, query, max) {
      const ids: string[] = [];
      let page: string | undefined;
      do {
        const q = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - ids.length)) });
        if (page) q.set('pageToken', page);
        const r = await json<{ messages?: { id: string }[]; nextPageToken?: string }>(await fetchFn(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${q}`, { headers: auth(accessToken) }));
        ids.push(...(r.messages ?? []).map((m) => m.id));
        page = r.nextPageToken;
      } while (page && ids.length < max);
      return ids;
    },
    async getMessage(accessToken, id) {
      const r = await json<{ id: string; internalDate: string; payload?: Part & { headers?: { name: string; value: string }[] } }>(
        await fetchFn(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, { headers: auth(accessToken) }),
      );
      const subject = r.payload?.headers?.find((h) => h.name.toLowerCase() === 'subject')?.value ?? '';
      return { id: r.id, internalDate: Number(r.internalDate), subject, body: bodyOf(r.payload) };
    },
    async revoke(t) {
      await fetchFn('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: t }),
      }).catch(() => undefined);
    },
  };
}

/** Same message, same id, every time. So running a sync twice can never make two entries. */
export function entryId(userId: string, messageId: string): string {
  const h = createHash('sha256').update(`gmail:${userId}:${messageId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

const FIRST_WINDOW_MS = 30 * 86_400_000;
const OVERLAP_MS = 86_400_000;
const MAX_MESSAGES = 300;

export interface GmailSyncResult {
  added: number;
  skipped: number;
  needsReconnect: boolean;
}

/** Stores the connection after Google sends the user back. The first sync looks 30 days back. */
export async function saveConnection(prisma: PrismaClient, google: GoogleApi, cfg: GmailConfig, userId: string, code: string, now = new Date()) {
  const { refreshToken, accessToken } = await google.exchangeCode(code);
  const email = await google.profileEmail(accessToken);
  const data = { email, refreshTokenEnc: encrypt(refreshToken, cfg.tokenKey), needsReconnect: false };
  await prisma.gmailConnection.upsert({
    where: { userId },
    create: { userId, ...data, syncedUntil: new Date(now.getTime() - FIRST_WINDOW_MS) },
    update: data,
  });
}

/**
 * Finds new bank alert emails, saves what it can read as entries and sends unclear ones to review.
 * Safe to repeat: entry ids come from the message id, and the shared write rules catch duplicates.
 */
export async function syncGmail(prisma: PrismaClient, google: GoogleApi, cfg: GmailConfig, userId: string, now = new Date()): Promise<GmailSyncResult> {
  const conn = await prisma.gmailConnection.findUnique({ where: { userId } });
  if (!conn) return { added: 0, skipped: 0, needsReconnect: false };

  let access: string;
  try {
    access = await google.accessToken(decrypt(conn.refreshTokenEnc, cfg.tokenKey));
  } catch (e) {
    if (e instanceof InvalidGrantError) {
      await prisma.gmailConnection.update({ where: { userId }, data: { needsReconnect: true } });
      return { added: 0, skipped: 0, needsReconnect: true };
    }
    throw e;
  }

  const account = (await prisma.account.findFirst({ where: { userId, type: 'BANK' } })) ?? (await prisma.account.findFirst({ where: { userId } }));
  if (!account) return { added: 0, skipped: 0, needsReconnect: false };

  const after = (conn.syncedUntil.getTime() - OVERLAP_MS) / 1000;
  const ids = await google.listIds(access, gmailQuery(after), MAX_MESSAGES);
  let added = 0;
  let skipped = 0;

  for (const id of ids) {
    const msg = await google.getMessage(access, id);
    const parsed = parseBankEmail(msg.subject, msg.body);
    if (parsed.status === 'ignored') {
      skipped += 1;
      continue;
    }
    const t: ParsedEmail = parsed.txn;
    const out = await upsertTransaction(prisma, userId, {
      id: entryId(userId, msg.id),
      type: t.type,
      amountPaise: t.amountPaise,
      categoryId: null,
      accountId: account.id,
      occurredAt: new Date(msg.internalDate).toISOString(),
      note: '',
      merchant: t.merchant,
      source: 'EMAIL',
      refNo: t.refNo,
      last4: t.last4,
      needsReview: parsed.status === 'review',
      baseVersion: 0,
      deletedAt: null,
    });
    if (out.kind === 'applied' && out.created) added += 1;
    else if (out.kind === 'flagged') added += 1;
    else if (out.kind === 'rejected') skipped += 1;
  }

  await prisma.gmailConnection.update({ where: { userId }, data: { syncedUntil: now, lastSyncAt: now, lastAdded: added, lastSkipped: skipped } });
  return { added, skipped, needsReconnect: false };
}

/** Called by the worker. One user failing never stops the others. */
export async function syncAllGmail(prisma: PrismaClient, google: GoogleApi, cfg: GmailConfig, now = new Date()): Promise<{ users: number; added: number }> {
  const conns = await prisma.gmailConnection.findMany({ where: { needsReconnect: false }, select: { userId: true } });
  let added = 0;
  for (const c of conns) {
    try {
      added += (await syncGmail(prisma, google, cfg, c.userId, now)).added;
    } catch (err) {
      console.error('gmail sync failed for one user', err instanceof Error ? err.message : err);
    }
  }
  return { users: conns.length, added };
}
