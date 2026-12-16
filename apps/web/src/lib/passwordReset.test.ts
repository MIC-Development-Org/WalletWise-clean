import { describe, expect, it } from 'vitest';
import { resetErrorMessage, tokenFromHash } from './passwordReset';

const TOKEN = 'Ab3-_xYz0123456789AbCdEfGhIjKlMnOpQrStUvW';

describe('reset link', () => {
  it('reads the token from the part of the address after the hash', () => {
    expect(tokenFromHash(`#token=${TOKEN}`)).toBe(TOKEN);
  });

  it('ignores anything that is not a plain token, so a bad link just shows the "does not work" page', () => {
    for (const bad of ['', '#', '#token=', '#token=short', `#token=${TOKEN}&x=1`, `#token=${TOKEN}extra/slash`, `#other=${TOKEN}`, `token=${TOKEN}`, `#token=${'a'.repeat(201)}`]) {
      expect(tokenFromHash(bad), bad).toBeNull();
    }
  });
});

describe('reset error messages', () => {
  it('tells the person what to do for each failure', () => {
    expect(resetErrorMessage('invalid_or_expired_token')).toContain('Ask for a new one');
    expect(resetErrorMessage('invalid_request')).toContain('10 characters');
    expect(resetErrorMessage('Too Many Requests')).toContain('Wait a minute');
  });

  it('treats an unknown failure as being offline', () => {
    expect(resetErrorMessage('Failed to fetch')).toContain('Check your connection');
  });
});
