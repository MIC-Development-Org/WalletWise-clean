import { verifyAccountPassword } from './api';
import { db, getMeta, setMeta } from './db';

const KEY = 'devicePin';
const ROUNDS = 600_000;
const MAX_DELAY_MS = 5 * 60_000;

export const PIN_TIMEOUTS = [1, 5, 10, 15, 30] as const;
export type PinTimeout = (typeof PIN_TIMEOUTS)[number];
export const DEFAULT_PIN_TIMEOUT: PinTimeout = 5;

interface Verifier {
  salt: Uint8Array<ArrayBuffer>;
  digest: Uint8Array<ArrayBuffer>;
}

export interface DevicePin extends Verifier {
  revision: string;
  ownerId: string;
  timeout: PinTimeout;
  failures: number;
  retryAt: number;
  version: 1;
}

export type PinCheck =
  | { status: 'ok'; pin: DevicePin | null }
  | { status: 'invalid' | 'changed' }
  | { status: 'incorrect' | 'throttled'; retryAt: number };

export function pinInputError(pin: string, confirmation?: string): string {
  if (!/^\d{6}$/.test(pin)) return 'Enter a six-digit PIN.';
  if (confirmation !== undefined && pin !== confirmation) return 'The PINs do not match.';
  return '';
}

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new TextEncoder().encode(pin);
  try {
    const key = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
    const digest = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, key, 256);
    return new Uint8Array(digest);
  } finally {
    bytes.fill(0);
  }
}

async function newVerifier(pin: string, confirmation: string): Promise<Verifier> {
  const error = pinInputError(pin, confirmation);
  if (error) throw new Error(error);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt, digest: await derive(pin, salt) };
}

function sameDigest(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false;
  let different = 0;
  for (let i = 0; i < left.length; i++) different |= left[i]! ^ right[i]!;
  return different === 0;
}

export const readDevicePin = async () => (await getMeta<DevicePin>(KEY)) ?? null;

function updatedPin(pin: DevicePin, verifier: Verifier): DevicePin {
  return { ...pin, ...verifier, revision: crypto.randomUUID(), failures: 0, retryAt: 0 };
}

export async function setupPin(ownerId: string, pin: string, confirmation: string): Promise<DevicePin> {
  const verifier = await newVerifier(pin, confirmation);
  return db.transaction('rw', db.meta, async () => {
    if (!ownerId || await getMeta<string>('userId') !== ownerId || await readDevicePin()) throw new Error('pin_changed');
    const record: DevicePin = {
      ...verifier, ownerId, revision: crypto.randomUUID(), timeout: DEFAULT_PIN_TIMEOUT, failures: 0, retryAt: 0, version: 1,
    };
    await setMeta(KEY, record);
    return record;
  });
}

async function verifyPin(
  pin: string,
  revision: string,
  onVerified?: (current: DevicePin) => Promise<DevicePin | null>,
): Promise<PinCheck> {
  if (pinInputError(pin)) return { status: 'invalid' };
  const before = await readDevicePin();
  if (!before || before.revision !== revision || before.version !== 1) return { status: 'changed' };
  if (before.retryAt > Date.now()) return { status: 'throttled', retryAt: before.retryAt };

  const valid = sameDigest(await derive(pin, before.salt), before.digest);
  const replacement = valid && onVerified ? await onVerified(before) : undefined;
  return db.transaction('rw', db.meta, async () => {
    const current = await readDevicePin();
    if (!current || current.revision !== revision || await getMeta<string>('userId') !== current.ownerId) return { status: 'changed' };
    if (current.retryAt > Date.now()) return { status: 'throttled', retryAt: current.retryAt };

    if (!valid) {
      const failures = current.failures + 1;
      const delay = Math.min(MAX_DELAY_MS, 1000 * 2 ** (failures - 1));
      const retryAt = Date.now() + delay;
      await setMeta(KEY, { ...current, failures, retryAt });
      return { status: 'incorrect', retryAt };
    }

    const verified = replacement === undefined
      ? { ...current, failures: 0, retryAt: 0 }
      : replacement && { ...replacement, timeout: current.timeout };
    if (verified) await setMeta(KEY, verified);
    else await db.meta.delete(KEY);
    return { status: 'ok', pin: verified };
  });
}

export const unlockPin = (pin: string, revision: string) => verifyPin(pin, revision);
export const changePin = (oldPin: string, pin: string, confirmation: string, revision: string) =>
  verifyPin(oldPin, revision, async (current) => updatedPin(current, await newVerifier(pin, confirmation)));
export const disablePin = (pin: string, revision: string) => verifyPin(pin, revision, async () => null);

export async function updatePinTimeout(timeout: PinTimeout, revision: string) {
  if (!PIN_TIMEOUTS.includes(timeout)) throw new Error('invalid_timeout');
  await db.transaction('rw', db.meta, async () => {
    const pin = await readDevicePin();
    if (!pin || pin.revision !== revision) throw new Error('pin_changed');
    await setMeta(KEY, { ...pin, timeout });
  });
}

export async function lockDevice(revision: string) {
  await db.transaction('rw', db.meta, async () => {
    const pin = await readDevicePin();
    if (pin?.revision === revision) await setMeta(KEY, { ...pin, revision: crypto.randomUUID() });
  });
}

export async function recoverPin(email: string, password: string, pin: string, confirmation: string, revision: string) {
  const before = await readDevicePin();
  if (!before || before.revision !== revision || before.ownerId !== await getMeta<string>('userId')) throw new Error('pin_changed');
  await verifyAccountPassword(email, password, before.ownerId);
  const verifier = await newVerifier(pin, confirmation);
  await db.transaction('rw', db.meta, async () => {
    const current = await readDevicePin();
    if (!current || current.revision !== revision || current.ownerId !== await getMeta<string>('userId')) throw new Error('pin_changed');
    await setMeta(KEY, updatedPin(current, verifier));
  });
}
