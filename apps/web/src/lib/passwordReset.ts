import { api } from './api';

/**
 * The reset link looks like /reset-password#token=... The token sits after the # on purpose: a browser never
 * sends that part to any server, and never passes it on in a Referer header.
 */
export function tokenFromHash(hash: string): string | null {
  return /^#token=([A-Za-z0-9_-]{20,200})$/.exec(hash)?.[1] ?? null;
}

/** Always succeeds from the caller's side, whether or not the email has an account. */
export const requestPasswordReset = (email: string) =>
  api<void>('/api/v1/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) });

export const resetPassword = (token: string, password: string) =>
  api<void>('/api/v1/auth/reset', { method: 'POST', body: JSON.stringify({ token, password }) });

const MESSAGES: Record<string, string> = {
  invalid_or_expired_token: 'This link has expired or was already used. Ask for a new one.',
  invalid_request: 'Check the details. The password needs at least 10 characters.',
  'Too Many Requests': 'Too many tries. Wait a minute and try again.',
};

/** Turns an API error into something a person can act on. Anything unknown is treated as being offline. */
export const resetErrorMessage = (code: string) => MESSAGES[code] ?? 'Could not reach the server. Check your connection and try again.';
