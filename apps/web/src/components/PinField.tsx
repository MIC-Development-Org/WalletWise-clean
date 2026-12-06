import { useEffect, useState } from 'react';
import { Field } from '@/components/kit';
import { Input } from '@/components/ui/input';
import type { PinCheck } from '@/lib/pin';

export function PinField({ label, value, onChange, autoFocus = false, error }: {
  label: string; value: string; onChange: (s: string) => void; autoFocus?: boolean; error?: string;
}) {
  return (
    <Field label={label} error={error}>
      {(id) => (
        <Input
          id={id}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoFocus={autoFocus}
          aria-invalid={!!error}
          className="h-11"
        />
      )}
    </Field>
  );
}

export function usePinWait(retryAt: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (retryAt <= Date.now()) return;
    const deadline = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= retryAt) window.clearInterval(deadline);
    }, 250);
    return () => window.clearInterval(deadline);
  }, [retryAt]);
  return Math.max(0, Math.ceil((retryAt - Math.max(now, Date.now())) / 1000));
}

export function pinCheckMessage(result: Exclude<PinCheck, { status: 'ok' }>): string {
  switch (result.status) {
    case 'incorrect': return 'That PIN is incorrect.';
    case 'throttled': return 'Wait before trying again.';
    case 'invalid': return 'Enter a six-digit PIN.';
    case 'changed': return 'The PIN changed on this device. Try again.';
  }
}
