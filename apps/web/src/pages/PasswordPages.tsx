import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { Field, primaryAction } from '@/components/kit';
import { Logo } from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requestPasswordReset, resetErrorMessage, resetPassword, tokenFromHash } from '@/lib/passwordReset';
import { PAGES, Seo } from '@/site/seo';

function Shell({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-5 py-10">
        <Link to="/login" aria-label="Back to sign in" className="mb-10">
          <Logo />
        </Link>
        <h1 className="text-3xl font-medium tracking-tight">{title}</h1>
        {intro && <p className="mt-2 text-sm text-muted-foreground">{intro}</p>}
        {children}
      </main>
    </div>
  );
}

const alertCls = 'rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive';
const linkCls = 'text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline';

/** Step one: ask for a link. The answer is the same whether or not the email has an account. */
export function ForgotPassword() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const email = String(new FormData(e.currentTarget).get('email') ?? '');
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(resetErrorMessage((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Forgot your password?" intro={sent ? undefined : 'Enter your account email and we will send you a link to choose a new one.'}>
      <Seo page={PAGES.forgotPassword} />
      {sent ? (
        <div className="mt-8 space-y-4" role="status">
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-primary">
            <MailCheck className="size-5" aria-hidden="true" />
          </span>
          <p className="text-sm text-muted-foreground">
            If there is an account for that email, a reset link is on its way. It works once and for 30 minutes. Check your spam folder if it does not show up in a minute or two.
          </p>
          <Link to="/login" className={linkCls}>
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-8 space-y-4">
          <Field label="Email">{(id) => <Input id={id} name="email" type="email" required autoFocus autoComplete="email" className="h-11" />}</Field>
          {error && (
            <p role="alert" className={alertCls}>
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy} className={primaryAction}>
            {busy ? 'Please wait…' : 'Send reset link'}
          </Button>
          <Link to="/login" className={`${linkCls} block`}>
            Back to sign in
          </Link>
        </form>
      )}
    </Shell>
  );
}

/** Step two: the link from the email lands here. */
export function ResetPassword() {
  const [token] = useState(() => tokenFromHash(window.location.hash));
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password') ?? '');
    if (password !== String(form.get('confirm') ?? '')) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await resetPassword(token, password);
      // The link is used up, so take the token out of the address bar too.
      window.history.replaceState(null, '', window.location.pathname);
      setDone(true);
    } catch (err) {
      setError(resetErrorMessage((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Shell title="Password changed" intro="Every device was signed out. Sign in with your new password.">
        <Seo page={PAGES.resetPassword} />
        <Link to="/login" className={`${primaryAction} mt-8 inline-flex items-center justify-center rounded-full`}>
          Sign in
        </Link>
      </Shell>
    );
  }

  if (!token) {
    return (
      <Shell title="This link does not work" intro="It may be incomplete, expired or already used. Ask for a new one.">
        <Seo page={PAGES.resetPassword} />
        <Link to="/forgot-password" className={`${primaryAction} mt-8 inline-flex items-center justify-center rounded-full`}>
          Get a new link
        </Link>
      </Shell>
    );
  }

  return (
    <Shell title="Choose a new password" intro="Use at least 10 characters.">
      <Seo page={PAGES.resetPassword} />
      <form onSubmit={submit} className="mt-8 space-y-4">
        <Field label="New password">
          {(id) => <Input id={id} name="password" type="password" required minLength={10} maxLength={128} autoFocus autoComplete="new-password" className="h-11" />}
        </Field>
        <Field label="Confirm new password">
          {(id) => <Input id={id} name="confirm" type="password" required minLength={10} maxLength={128} autoComplete="new-password" className="h-11" />}
        </Field>
        {error && (
          <p role="alert" className={alertCls}>
            {error}{' '}
            {error.startsWith('This link') && (
              <Link to="/forgot-password" className="underline">
                Get a new link
              </Link>
            )}
          </p>
        )}
        <Button type="submit" disabled={busy} className={primaryAction}>
          {busy ? 'Please wait…' : 'Change password'}
        </Button>
      </form>
    </Shell>
  );
}
