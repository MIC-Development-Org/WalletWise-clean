import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, clearSession, hasSession, SESSION_KEY, sessionScope, setSession, verifyAccountPassword } from './api';

const storage = new Map<string, string>();
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  storage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal('navigator', {});
  clearSession();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (value: unknown) => Response.json(value);
const active = { accessToken: 'active-access', refreshToken: 'active-refresh' };
const temporary = { accessToken: 'temporary-access', refreshToken: 'temporary-refresh' };

describe('PIN recovery account proof', () => {
  it('uses fresh password credentials and revokes only the temporary session', async () => {
    setSession(active);
    const scope = sessionScope();
    fetchMock.mockResolvedValueOnce(json(temporary)).mockResolvedValueOnce(json({ id: 'owner' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await verifyAccountPassword('owner@example.test', 'fixture-password', 'owner');
    const [loginUrl, login] = fetchMock.mock.calls[0]!;
    const [meUrl, me] = fetchMock.mock.calls[1]!;
    const [logoutUrl, logout] = fetchMock.mock.calls[2]!;
    expect(String(loginUrl)).toMatch(/\/auth\/login$/);
    expect(login).toMatchObject({ credentials: 'omit', cache: 'no-store', body: '{"email":"owner@example.test","password":"fixture-password"}' });
    expect(login?.headers).not.toHaveProperty('Authorization');
    expect(String(meUrl)).toMatch(/\/me$/);
    expect(me).toMatchObject({ cache: 'no-store', headers: { Authorization: 'Bearer temporary-access' } });
    expect(String(logoutUrl)).toMatch(/\/auth\/logout$/);
    expect(logout?.body).toBe('{"refreshToken":"temporary-refresh"}');
    expect(sessionScope()).toBe(scope);
    expect(storage.get(SESSION_KEY)).toContain('active-refresh');
  });

  it('rejects the correct password for a different account and never falls back to the current token', async () => {
    setSession(active);
    fetchMock.mockResolvedValueOnce(json(temporary)).mockResolvedValueOnce(json({ id: 'someone-else' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(verifyAccountPassword('other@example.test', 'fixture-password', 'owner')).rejects.toThrow('invalid_credentials');
    expect(hasSession()).toBe(true);
    expect(storage.get(SESSION_KEY)).toContain('active-refresh');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('browser session scope', () => {
  it('accepts valid stored and legacy sessions but rejects malformed or incomplete sessions', () => {
    storage.set(SESSION_KEY, JSON.stringify({ scope: 'scope-1', refreshToken: 'refresh-1' }));
    expect(hasSession()).toBe(true);
    expect(sessionScope()).toBe('scope-1');

    storage.delete(SESSION_KEY);
    storage.set('mt.refresh', 'legacy-refresh');
    expect(hasSession()).toBe(true);
    expect(sessionScope()).toBe('legacy');

    for (const corrupt of ['{', 'null', '"text"', JSON.stringify({ scope: 'scope-only' }), JSON.stringify({ scope: '', refreshToken: 'bad' }), JSON.stringify({ scope: 4, refreshToken: 'bad' })]) {
      storage.set(SESSION_KEY, corrupt);
      storage.set('mt.refresh', 'stale-legacy-refresh');
      expect(() => hasSession()).not.toThrow();
      expect(hasSession()).toBe(false);
      expect(sessionScope()).toBe('unreadable');
    }
  });

  it('treats an unreadable session as signed out and lets the user sign in again', async () => {
    storage.set(SESSION_KEY, '{not json');
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'unauthorized' }, { status: 401 }));
    await expect(api('/api/v1/me')).rejects.toThrow('unauthorized');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/api\/v1\/me$/);

    setSession(active);
    expect(hasSession()).toBe(true);
    expect(sessionScope()).not.toBe('unreadable');
  });

  it('rejects an old response after sign-out or account switching', async () => {
    setSession(active);
    let deliver!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { deliver = resolve; }));
    const old = api('/api/v1/me');

    clearSession();
    setSession(temporary);
    deliver(json({ id: 'old-account' }));
    await expect(old).rejects.toThrow('session_changed');
  });

  it('drops an obsolete in-memory token after another tab changes the stored session', async () => {
    setSession(active);
    storage.set(SESSION_KEY, JSON.stringify({ scope: 'other-tab', refreshToken: 'other-refresh' }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(json(temporary)).mockResolvedValueOnce(json({ id: 'other-account' }));
    await expect(api('/api/v1/me')).resolves.toEqual({ id: 'other-account' });
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty('Authorization');
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe('{"refreshToken":"other-refresh"}');
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toHaveProperty('Authorization', 'Bearer temporary-access');
  });
});
