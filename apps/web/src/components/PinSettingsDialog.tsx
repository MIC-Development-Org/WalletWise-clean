import { useState } from 'react';
import { usePinAccess } from '@/app/PinGate';
import { AppDialog, Field, NativeSelect, primaryAction } from '@/components/kit';
import { PinField, pinCheckMessage, usePinWait } from '@/components/PinField';
import { Button } from '@/components/ui/button';
import { hasSession, sessionScope } from '@/lib/api';
import { changePin, disablePin, pinInputError, PIN_TIMEOUTS, setupPin, updatePinTimeout, type PinTimeout } from '@/lib/pin';

export function PinSettingsDialog({ onClose }: { onClose: () => void }) {
  const { pin, ownerId, scopeReady, grant } = usePinAccess();
  const [mode, setMode] = useState<'manage' | 'setup' | 'change' | 'disable'>(pin ? 'manage' : 'setup');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wait = usePinWait(pin?.retryAt ?? 0);

  if (mode === 'manage' && pin) {
    return (
      <AppDialog open onClose={onClose} title="Application PIN" description="Lock WalletWise on this device.">
        <div className="space-y-4">
          <Field label="Lock after inactivity" hint="Locks after this long without use, or when you come back after being away for this long.">
            {(id) => (
              <NativeSelect id={id} value={pin.timeout} onChange={async (event) => {
                try {
                  await updatePinTimeout(Number(event.target.value) as PinTimeout, pin.revision);
                } catch {
                  setError('Could not save the lock timing. Try again.');
                }
              }}>
                {PIN_TIMEOUTS.map((n) => <option key={n} value={n}>{n} {n === 1 ? 'minute' : 'minutes'}</option>)}
              </NativeSelect>
            )}
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button variant="outline" className={primaryAction} onClick={() => { setError(''); setMode('change'); }}>Change PIN</Button>
          <Button variant="destructive" className={primaryAction} onClick={() => { setError(''); setMode('disable'); }}>Turn off PIN</Button>
        </div>
      </AppDialog>
    );
  }

  const title = mode === 'change' ? 'Change PIN' : mode === 'disable' ? 'Turn off PIN' : 'Set up application PIN';
  return (
    <AppDialog open onClose={busy ? () => {} : onClose} title={title} description="This PIN is for this device. It stops casual access to the app. It is not encryption.">
      <form noValidate className="space-y-4" onSubmit={async (event) => {
        event.preventDefault();
        if (busy || wait) return;
        const invalid = mode === 'disable' ? '' : pinInputError(newPin, confirmation);
        if (invalid) {
          setError(invalid);
          return;
        }
        const scope = sessionScope();
        setBusy(true);
        setError('');
        try {
          if (mode === 'setup' && ownerId && scopeReady && hasSession()) {
            const configured = await setupPin(ownerId, newPin, confirmation);
            grant(configured, scope);
            onClose();
          } else if (pin && (mode === 'change' || mode === 'disable')) {
            const result = mode === 'change' ? await changePin(currentPin, newPin, confirmation, pin.revision)
              : await disablePin(currentPin, pin.revision);
            if (result.status === 'ok') {
              if (result.pin) grant(result.pin, scope);
              onClose();
            } else {
              setError(pinCheckMessage(result));
            }
          } else {
            setError('Sign in and sync the wallet before setting a PIN.');
          }
        } catch {
          setError('Could not save the device lock. Try again.');
        } finally {
          setCurrentPin('');
          setNewPin('');
          setConfirmation('');
          setBusy(false);
        }
      }}>
        {mode !== 'setup' && <PinField label="Current PIN" value={currentPin} onChange={setCurrentPin} autoFocus />}
        {mode !== 'disable' && (
          <>
            <PinField label="New PIN" value={newPin} onChange={setNewPin} autoFocus={mode === 'setup'} />
            <PinField label="Confirm new PIN" value={confirmation} onChange={setConfirmation} />
          </>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {wait > 0 && <p className="text-sm text-muted-foreground">Try again in {wait} seconds.</p>}
        <Button type="submit" variant={mode === 'disable' ? 'destructive' : 'default'} className={primaryAction} disabled={busy || wait > 0}>
          {mode === 'disable' ? 'Turn off PIN' : 'Save PIN'}
        </Button>
      </form>
    </AppDialog>
  );
}
