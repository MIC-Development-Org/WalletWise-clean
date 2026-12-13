import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getMeta, setMeta, wipeLocal } from './db';
import { verifyAccountPassword } from './api';
import {
  changePin, disablePin, lockDevice, pinInputError, readDevicePin, recoverPin, setupPin, unlockPin, updatePinTimeout,
} from './pin';

vi.mock('./api', () => ({ verifyAccountPassword: vi.fn() }));

const OWNER = 'test-owner';
const PIN = '019382';
const NEXT = '703251';

beforeEach(async () => {
  await wipeLocal();
  await setMeta('userId', OWNER);
  vi.mocked(verifyAccountPassword).mockReset().mockResolvedValue(undefined);
});

afterEach(() => { vi.useRealTimers(); });

describe('device PIN', () => {
  it('requires exactly six digits, confirmation and a linked owner', async () => {
    for (const invalid of ['', ' 123456', '12345', '1234567', '12345a']) {
      expect(pinInputError(invalid)).toBe('Enter a six-digit PIN.');
    }
    expect(pinInputError(PIN, NEXT)).toBe('The PINs do not match.');
    await expect(setupPin(OWNER, PIN, NEXT)).rejects.toThrow('The PINs do not match.');
    await db.meta.delete('userId');
    await expect(setupPin(OWNER, PIN, PIN)).rejects.toThrow('pin_changed');
    expect(await readDevicePin()).toBeNull();
  });

  it('persists only a salted verifier and uses independent salts for the same PIN', async () => {
    const pin = await setupPin(OWNER, PIN, PIN);
    expect(pin).toMatchObject({ timeout: 5, ownerId: OWNER, failures: 0, retryAt: 0, version: 1 });
    expect(pin.salt).toHaveLength(16);
    expect(pin.digest).toHaveLength(32);
    db.close();
    await db.open();
    expect(await readDevicePin()).toEqual(pin);
    expect(JSON.stringify(await getMeta('devicePin'))).not.toContain(PIN);
    expect((await unlockPin(PIN, pin.revision)).status).toBe('ok');
    expect(await disablePin(PIN, pin.revision)).toEqual({ status: 'ok', pin: null });
    const samePin = await setupPin(OWNER, PIN, PIN);
    expect(samePin.salt).not.toEqual(pin.salt);
    expect(samePin.digest).not.toEqual(pin.digest);
  });

  it('serializes guesses across writers, restores cooldown after reload, and resets it on success', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const time = Date.UTC(2026, 11, 6);
    vi.setSystemTime(time);
    const pin = await setupPin(OWNER, PIN, PIN);

    const first = await Promise.all([unlockPin('000000', pin.revision), unlockPin('111111', pin.revision)]);
    expect(first.map((result) => result.status).sort()).toEqual(['incorrect', 'throttled']);
    db.close();
    await db.open();
    expect(await readDevicePin()).toMatchObject({ failures: 1, retryAt: time + 1000 });
    expect(await unlockPin(PIN, pin.revision)).toEqual({ status: 'throttled', retryAt: time + 1000 });

    vi.setSystemTime(time + 1000);
    expect(await unlockPin('123456', pin.revision)).toEqual({ status: 'incorrect', retryAt: time + 3000 });
    vi.setSystemTime(time + 3000);
    expect((await unlockPin(PIN, pin.revision)).status).toBe('ok');
    expect(await readDevicePin()).toMatchObject({ failures: 0, retryAt: 0 });
  });

  it('requires the current PIN for changes and turning protection off', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(100_000);
    const pin = await setupPin(OWNER, PIN, PIN);
    expect((await disablePin('000000', pin.revision)).status).toBe('incorrect');
    expect((await changePin(PIN, NEXT, NEXT, pin.revision)).status).toBe('throttled');
    vi.setSystemTime(101_000);
    const changed = await changePin(PIN, NEXT, NEXT, pin.revision);
    expect(changed.status).toBe('ok');
    const latest = await readDevicePin();
    expect(latest?.revision).not.toBe(pin.revision);
    expect((await unlockPin(PIN, pin.revision)).status).toBe('changed');
    expect(await disablePin(NEXT, latest!.revision)).toEqual({ status: 'ok', pin: null });
  });

  it('persists the inactivity choice, revokes a prior revision on manual lock, and clears on device wipe', async () => {
    const pin = await setupPin(OWNER, PIN, PIN);
    await updatePinTimeout(15, pin.revision);
    await lockDevice(pin.revision);
    db.close();
    await db.open();
    const locked = await readDevicePin();
    expect(locked).toMatchObject({ timeout: 15, ownerId: OWNER });
    expect(locked?.revision).not.toBe(pin.revision);
    expect(await unlockPin(PIN, pin.revision)).toEqual({ status: 'changed' });
    expect((await unlockPin(PIN, locked!.revision)).status).toBe('ok');
    await wipeLocal();
    expect(await readDevicePin()).toBeNull();
  });
});

describe('forgotten PIN recovery', () => {
  it('preserves the lock when online verification fails and sets a new PIN after verifying the owner', async () => {
    const pin = await setupPin(OWNER, PIN, PIN);
    vi.mocked(verifyAccountPassword).mockRejectedValueOnce(new Error('invalid_credentials'));
    await expect(recoverPin('owner@example.test', 'wrong', NEXT, NEXT, pin.revision)).rejects.toThrow('invalid_credentials');
    expect(await readDevicePin()).toEqual(pin);
    vi.mocked(verifyAccountPassword).mockRejectedValueOnce(new TypeError('Network unavailable'));
    await expect(recoverPin('owner@example.test', 'offline', NEXT, NEXT, pin.revision)).rejects.toThrow('Network unavailable');

    await recoverPin('owner@example.test', 'correct', NEXT, NEXT, pin.revision);
    expect(verifyAccountPassword).toHaveBeenLastCalledWith('owner@example.test', 'correct', OWNER);
    const reset = await readDevicePin();
    expect(reset?.revision).not.toBe(pin.revision);
    expect((await unlockPin(NEXT, reset!.revision)).status).toBe('ok');
  });

  it('abandons a recovery if the wallet owner changes while the proof is in flight', async () => {
    const pin = await setupPin(OWNER, PIN, PIN);
    vi.mocked(verifyAccountPassword).mockImplementationOnce(async () => {
      await wipeLocal();
      await setMeta('userId', 'another-owner');
    });
    await expect(recoverPin('owner@example.test', 'correct', NEXT, NEXT, pin.revision)).rejects.toThrow('pin_changed');
    expect(await readDevicePin()).toBeNull();
    expect(await getMeta('userId')).toBe('another-owner');
  });
});
