const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';

const LEGACY_KEY = 'mt.refresh';
export const SESSION_KEY = 'mt.session';
export const SESSION_EVENT = 'walletwise:session';
interface Tokens { accessToken: string; refreshToken: string }
interface Session { scope: string; refreshToken: string | null }
let access: { scope: string; token: string } | undefined;

/** Used when the stored session cannot be read. Signing in again replaces it. */
const UNREADABLE: Session = { scope: 'unreadable', refreshToken: null };

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const { scope, refreshToken } = value as Record<string, unknown>;
  return typeof scope === 'string' && scope.length > 0 && (typeof refreshToken === 'string' || refreshToken === null);
}

function session(): Session {
  const stored = localStorage.getItem(SESSION_KEY);
  if (stored === null) return { scope: 'legacy', refreshToken: localStorage.getItem(LEGACY_KEY) };
  try {
    const value: unknown = JSON.parse(stored);
    if (isSession(value)) return value;
  } catch {
    // A damaged value must not break the app. Treat it as signed out.
  }
  return UNREADABLE;
}

export const sessionScope = () => session().scope;

function storeTokens(tokens: Tokens, scope: string) {
  access = { scope, token: tokens.accessToken };
  localStorage.setItem(SESSION_KEY, JSON.stringify({ scope, refreshToken: tokens.refreshToken }));
  localStorage.removeItem(LEGACY_KEY);
}

export function setSession(tokens: Tokens) {
  storeTokens(tokens, crypto.randomUUID());
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export function clearSession() {
  access = undefined;
  const scope = crypto.randomUUID();
  localStorage.setItem(SESSION_KEY, JSON.stringify({ scope, refreshToken: null }));
  localStorage.removeItem(LEGACY_KEY);
  window.dispatchEvent(new Event(SESSION_EVENT));
  return scope;
}

async function revoke(refreshToken: string) {
  await fetch(`${BASE}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  }).catch(() => {});
}

/** Ends this device's session and revokes the refresh token on the server. */
export async function logout() {
  const { refreshToken } = session();
  const scope = clearSession();
  if (refreshToken) await revoke(refreshToken);
  return scope;
}

export function hasSession() {
  return session().refreshToken !== null;
}

function currentAccess(scope: string) {
  return access?.scope === scope ? access.token : undefined;
}

async function refresh(scope: string, rejectedToken: string | undefined): Promise<boolean> {
  async function rotate() {
    const current = session();
    if (current.scope !== scope || !current.refreshToken) return false;
    const token = currentAccess(scope);
    if (token && token !== rejectedToken) return true;
    const res = await fetch(`${BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    });
    const data = res.ok ? await res.json() as Tokens : null;
    const latest = session();
    if (latest.scope !== scope || latest.refreshToken !== current.refreshToken) return false;
    if (!data) {
      clearSession();
      return false;
    }
    storeTokens(data, scope);
    return true;
  }

  return navigator.locks ? navigator.locks.request('walletwise:refresh-token', rotate) : rotate();
}

async function requestError(res: Response) {
  return new Error((await res.json().catch(() => ({}))).error ?? 'request_failed');
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const scope = sessionScope();
  const run = (token: string | undefined) =>
    fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...init.headers },
    });

  const token = currentAccess(scope);
  let res = await run(token);
  if (res.status === 401 && !path.startsWith('/api/v1/auth/') && (await refresh(scope, token))) {
    res = await run(currentAccess(scope));
  }
  if (sessionScope() !== scope) throw new Error('session_changed');
  if (!res.ok) throw await requestError(res);
  return res.status === 204 ? (undefined as T) : res.json();
}

/** Password recovery must prove ownership using a fresh login, never the active session. */
export async function verifyAccountPassword(email: string, password: string, ownerId: string): Promise<void> {
  const login = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw await requestError(login);
  const tokens = await login.json() as Tokens;
  try {
    const me = await fetch(`${BASE}/api/v1/me`, {
      credentials: 'omit', cache: 'no-store', headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    if (!me.ok) throw await requestError(me);
    if ((await me.json()).id !== ownerId) throw new Error('invalid_credentials');
  } finally {
    void revoke(tokens.refreshToken);
  }
}
