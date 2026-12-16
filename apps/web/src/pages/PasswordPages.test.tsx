import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForgotPassword, ResetPassword } from './PasswordPages';

const page = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const TOKEN = 'Ab3-_xYz0123456789AbCdEfGhIjKlMnOpQrStUvW';

afterEach(() => vi.unstubAllGlobals());

describe('forgot password page', () => {
  it('asks for an email and nothing else, and links back to sign in', () => {
    const html = page(<ForgotPassword />);
    expect(html).toContain('Forgot your password?');
    expect(html).toContain('name="email"');
    expect(html).toContain('type="email"');
    expect(html).not.toContain('type="password"');
    expect(html).toContain('href="/login"');
  });
});

describe('reset password page', () => {
  it('shows the new password form when the link carries a token', () => {
    vi.stubGlobal('window', { location: { hash: `#token=${TOKEN}`, pathname: '/reset-password' } });
    const html = page(<ResetPassword />);
    expect(html).toContain('Choose a new password');
    expect(html).toContain('name="password"');
    expect(html).toContain('name="confirm"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('minLength="10"');
    // The token never appears in the page itself.
    expect(html).not.toContain(TOKEN);
  });

  it('shows a clear dead end, with a way to get a new link, when there is no usable token', () => {
    for (const hash of ['', '#token=short']) {
      vi.stubGlobal('window', { location: { hash, pathname: '/reset-password' } });
      const html = page(<ResetPassword />);
      expect(html).toContain('This link does not work');
      expect(html).toContain('href="/forgot-password"');
      expect(html).not.toContain('name="password"');
    }
  });
});
