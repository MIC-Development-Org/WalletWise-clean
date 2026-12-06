import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Outlet } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { LockKeyhole } from 'lucide-react';
import { Field, primaryAction } from '@/components/kit';
import { Logo } from '@/components/Logo';
import { PinField, pinCheckMessage, usePinWait } from '@/components/PinField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { hasSession, SESSION_EVENT, SESSION_KEY, sessionScope } from '@/lib/api';
import { db, getMeta } from '@/lib/db';
import { lockDevice, pinInputError, readDevicePin, recoverPin, unlockPin, type DevicePin } from '@/lib/pin';
import { syncNow } from '@/lib/sync';

interface PinAccess {
  pin: DevicePin | null;
  ownerId: string | undefined;
  loading: boolean;
  readFailed: boolean;
  unlocked: boolean;
  scopeReady: boolean;
  grant: (pin: DevicePin, scope: string) => void;
  lockHere: () => void;
  lockAll: () => Promise<void>;
}

const PinContext = createContext<PinAccess | null>(null);

export function usePinAccess() {
  const access = useContext(PinContext);
  if (!access) throw new Error('Missing PIN provider');
  return access;
}

export function PinProvider({ children }: { children: ReactNode }) {
  const state = useLiveQuery(async () => {
    try {
      return await db.transaction('r', db.meta, async () => ({
        pin: await readDevicePin(), ownerId: await getMeta<string>('userId'),
        walletScope: await getMeta<string>('walletSessionScope'), readFailed: false,
      }));
    } catch {
      return { pin: null, ownerId: undefined, walletScope: undefined, readFailed: true };
    }
  });
  const [scope, setScope] = useState(sessionScope);
  const [grantState, setGrant] = useState<{ revision: string; scope: string } | null>(null);
  const pin = state?.pin ?? null;
  const scopeReady = !hasSession() || (state?.walletScope ?? 'legacy') === scope;
  const unlocked = scopeReady && !!pin && pin.ownerId === state?.ownerId && pin.revision === grantState?.revision && scope === grantState.scope;
  const lockHere = useCallback(() => setGrant(null), []);

  useEffect(() => {
    function sessionChanged() {
      const next = sessionScope();
      setScope((previous) => previous === next ? previous : next);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === SESSION_KEY || event.key === null) sessionChanged();
    }
    window.addEventListener(SESSION_EVENT, sessionChanged);
    window.addEventListener('storage', onStorage);
    sessionChanged();
    return () => {
      window.removeEventListener(SESSION_EVENT, sessionChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const revision = pin?.revision;
  const timeout = pin?.timeout;
  useEffect(() => {
    if (!unlocked || !timeout) return;
    const delay = timeout * 60_000;
    let lastActivity = Date.now();
    let timer: number;
    const queue = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockHere, delay);
    };
    function activity() {
      if (Date.now() - lastActivity >= delay) {
        flushSync(lockHere);
        return;
      }
      lastActivity = Date.now();
      queue();
    }
    function hide() {
      flushSync(lockHere);
    }
    function visibility() {
      if (document.visibilityState === 'hidden') hide();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) hide();
    }

    const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;
    for (const event of activityEvents) window.addEventListener(event, activity, { capture: true, passive: true });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    queue();
    return () => {
      window.clearTimeout(timer);
      for (const event of activityEvents) window.removeEventListener(event, activity, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, [lockHere, revision, timeout, unlocked]);

  function grant(record: DevicePin, verifiedScope: string) {
    if (sessionScope() === verifiedScope) setGrant({ revision: record.revision, scope: verifiedScope });
  }

  async function lockAll() {
    lockHere();
    if (pin) await lockDevice(pin.revision);
  }

  return (
    <PinContext.Provider value={{ pin, ownerId: state?.ownerId, readFailed: !!state?.readFailed, loading: !state, unlocked, scopeReady, grant, lockHere, lockAll }}>
      {children}
    </PinContext.Provider>
  );
}

export function PinGate() {
  const access = usePinAccess();
  useEffect(() => access.lockHere, [access.lockHere]);

  if (access.loading || access.readFailed) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-5 text-foreground">
        <p role="status" className="text-sm text-muted-foreground">
          {access.readFailed ? 'WalletWise could not check the device lock. Reload to try again.' : 'Checking device lock…'}
        </p>
      </main>
    );
  }
  if (access.pin && !access.scopeReady) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-5 text-foreground">
        <p role="status" className="text-sm text-muted-foreground">WalletWise is locked while it checks the signed-in account.</p>
        <Button variant="outline" onClick={() => void syncNow()}>Retry sync</Button>
      </main>
    );
  }
  if (access.pin && !access.unlocked) return <LockedWallet pin={access.pin} />;
  return <Outlet />;
}

function LockedWallet({ pin }: { pin: DevicePin }) {
  const { grant } = usePinAccess();
  const [attempt, setAttempt] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const wait = usePinWait(pin.retryAt);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-5 py-10 text-foreground">
      <div className="w-full max-w-sm">
        <Logo className="mb-9 h-9" />
        <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-muted text-primary">
          <LockKeyhole className="size-5" aria-hidden="true" />
        </div>
        <h1 className="text-3xl font-medium tracking-tight">{showRecovery ? 'Reset your PIN' : 'WalletWise is locked'}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {showRecovery ? 'Sign in with the account linked to this wallet to reset the PIN.' : 'Enter your PIN to open your wallet.'}
        </p>
        {showRecovery ? (
          <RecoveryForm
            revision={pin.revision}
            onBack={() => setShowRecovery(false)}
            onReset={() => {
              setAttempt('');
              setError('');
              setNotice('PIN reset. Enter your new PIN to unlock.');
              setShowRecovery(false);
            }}
          />
        ) : (
          <>
            {notice && <p role="status" className="mt-4 text-sm text-primary">{notice}</p>}
            <form noValidate className="mt-6 space-y-4" onSubmit={async (event) => {
              event.preventDefault();
              if (busy || wait) return;
              const scope = sessionScope();
              setBusy(true);
              setError('');
              setNotice('');
              try {
                const result = await unlockPin(attempt, pin.revision);
                if (result.status === 'ok' && result.pin) grant(result.pin, scope);
                else if (result.status !== 'ok') setError(pinCheckMessage(result));
              } catch {
                setError('Could not verify the PIN on this device.');
              } finally {
                setAttempt('');
                setBusy(false);
              }
            }}>
              <PinField label="PIN" value={attempt} onChange={setAttempt} autoFocus error={error} />
              {wait > 0 && <p className="text-sm text-muted-foreground">Try again in {wait} seconds.</p>}
              <Button type="submit" className={primaryAction} disabled={busy || wait > 0}>Unlock wallet</Button>
            </form>
            <Button type="button" variant="ghost" className="mt-3" disabled={busy} onClick={() => {
              setAttempt('');
              setShowRecovery(true);
            }}>
              Forgot PIN?
            </Button>
          </>
        )}
      </div>
    </main>
  );
}

function RecoveryForm({ revision, onBack, onReset }: { revision: string; onBack: () => void; onReset: () => void }) {
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <form className="mt-6 space-y-4" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      const invalid = pinInputError(pin, confirmation);
      if (invalid) {
        setError(invalid);
        return;
      }
      const form = new FormData(event.currentTarget);
      const password = String(form.get('password'));
      const passwordField = event.currentTarget.elements.namedItem('password');
      if (passwordField instanceof HTMLInputElement) passwordField.value = '';
      setBusy(true);
      setError('');
      try {
        await recoverPin(String(form.get('email')), password, pin, confirmation, revision);
        onReset();
      } catch (err) {
        const code = (err as Error).message;
        setError(code === 'invalid_credentials' ? 'Use the email and password for the account linked to this wallet.'
          : code === 'pin_changed' ? 'The device lock changed. Return to the lock screen and try again.'
          : 'Could not verify your account. Connect to the internet and try again.');
      } finally {
        setPin('');
        setConfirmation('');
        setBusy(false);
      }
    }}>
      <Field label="Account email">
        {(id) => <Input id={id} name="email" type="email" autoComplete="username" autoFocus required className="h-11" />}
      </Field>
      <Field label="Account password">
        {(id) => <Input id={id} name="password" type="password" autoComplete="current-password" required className="h-11" />}
      </Field>
      <PinField label="New PIN" value={pin} onChange={setPin} />
      <PinField label="Confirm new PIN" value={confirmation} onChange={setConfirmation} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className={primaryAction} disabled={busy}>Reset PIN</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={onBack}>Back to unlock</Button>
    </form>
  );
}
