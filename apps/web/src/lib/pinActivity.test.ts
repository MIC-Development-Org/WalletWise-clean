import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monitorPinInactivity } from './pinActivity';

const MINUTE = 60_000;
const TIMEOUT = 5 * MINUTE;

let page: EventTarget;
let doc: EventTarget & { visibilityState: DocumentVisibilityState };

function setVisibility(state: DocumentVisibilityState) {
  doc.visibilityState = state;
  doc.dispatchEvent(new Event('visibilitychange'));
}

function pageTransition(type: 'pagehide' | 'pageshow', persisted: boolean) {
  page.dispatchEvent(Object.assign(new Event(type), { persisted }));
}

/** Hides the app, waits, then brings it back. */
function goAway(ms: number) {
  setVisibility('hidden');
  vi.advanceTimersByTime(ms);
  setVisibility('visible');
}

function start(timeout = TIMEOUT) {
  const locked = vi.fn();
  const stop = monitorPinInactivity(timeout, locked);
  return { locked, stop };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-12-01T10:00:00.000Z'));
  page = new EventTarget();
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', doc);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PIN lock while the app is hidden', () => {
  it('does not lock when the app is hidden and comes back before the timeout', () => {
    const { locked, stop } = start();
    goAway(TIMEOUT - 1);
    expect(locked).not.toHaveBeenCalled();
    stop();
  });

  it('does not lock while hidden, even past the timeout, and locks once on return', () => {
    const { locked, stop } = start();
    setVisibility('hidden');
    vi.advanceTimersByTime(TIMEOUT * 3);
    expect(locked).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });

  it('locks on return when hidden for exactly the timeout', () => {
    const { locked, stop } = start();
    goAway(TIMEOUT);
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });

  it('follows the configured timeout', () => {
    const short = start(MINUTE);
    goAway(MINUTE);
    expect(short.locked).toHaveBeenCalledOnce();
    short.stop();

    const long = start(30 * MINUTE);
    goAway(29 * MINUTE);
    expect(long.locked).not.toHaveBeenCalled();
    long.stop();
  });

  it('restarts the foreground countdown after a short trip away', () => {
    const { locked, stop } = start();
    vi.advanceTimersByTime(4 * MINUTE);
    goAway(2 * MINUTE);
    vi.advanceTimersByTime(TIMEOUT - 1);
    expect(locked).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });

  it('treats a back/forward cache restore like returning to the tab', () => {
    const quick = start();
    pageTransition('pagehide', true);
    vi.advanceTimersByTime(MINUTE);
    pageTransition('pageshow', true);
    expect(quick.locked).not.toHaveBeenCalled();
    quick.stop();

    const late = start();
    pageTransition('pagehide', true);
    vi.advanceTimersByTime(TIMEOUT);
    pageTransition('pageshow', true);
    expect(late.locked).toHaveBeenCalledOnce();
    late.stop();
  });

  it('measures from the first hide when hide events repeat', () => {
    const { locked, stop } = start();
    setVisibility('hidden');
    vi.advanceTimersByTime(3 * MINUTE);
    pageTransition('pagehide', false);
    vi.advanceTimersByTime(2 * MINUTE);
    setVisibility('visible');
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });
});

describe('PIN lock while the app is in the foreground', () => {
  it('locks after the timeout with no activity', () => {
    const { locked, stop } = start();
    vi.advanceTimersByTime(TIMEOUT - 1);
    expect(locked).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(locked).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(TIMEOUT * 2);
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });

  it('resets the countdown on activity', () => {
    const { locked, stop } = start();
    vi.advanceTimersByTime(TIMEOUT - MINUTE);
    page.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(TIMEOUT - 1);
    expect(locked).not.toHaveBeenCalled();
    page.dispatchEvent(new Event('keydown'));
    vi.advanceTimersByTime(TIMEOUT - 1);
    expect(locked).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });

  it('locks on the next activity if the timer was delayed past the timeout', () => {
    const { locked, stop } = start();
    // Move the clock without running timers, as a throttled or suspended page would.
    vi.setSystemTime(Date.now() + TIMEOUT);
    page.dispatchEvent(new Event('touchstart'));
    expect(locked).toHaveBeenCalledOnce();
    stop();
  });

  it('starts counting from the return when it begins while hidden', () => {
    doc.visibilityState = 'hidden';
    const { locked, stop } = start();
    vi.advanceTimersByTime(MINUTE);
    setVisibility('visible');
    expect(locked).not.toHaveBeenCalled();
    stop();
  });
});

describe('PIN monitor cleanup', () => {
  it('removes its timer and listeners', () => {
    const { locked, stop } = start();
    stop();
    vi.advanceTimersByTime(TIMEOUT * 2);
    goAway(TIMEOUT);
    page.dispatchEvent(new Event('pointerdown'));
    expect(locked).not.toHaveBeenCalled();
  });
});
