const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

/**
 * Calls `onTimeout` once when the wallet should lock:
 * - after `timeoutMs` in the foreground with no pointer, key, touch or wheel activity, or
 * - when the app comes back after being hidden for `timeoutMs` or longer.
 *
 * A shorter trip to the background (switching tabs, opening the camera or photo picker) does not lock.
 * Coming back counts as activity, so the foreground countdown starts again.
 * Returns a cleanup function that removes every listener and timer.
 */
export function monitorPinInactivity(timeoutMs: number, onTimeout: () => void): () => void {
  let lastActivity = Date.now();
  let hiddenAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const lock = () => {
    if (done) return;
    done = true;
    stop();
    onTimeout();
  };
  const restart = () => {
    lastActivity = Date.now();
    stop();
    timer = setTimeout(lock, timeoutMs);
  };

  function activity() {
    if (done || hiddenAt !== null) return;
    // Timers can be throttled or paused, so check the clock as well.
    if (Date.now() - lastActivity >= timeoutMs) lock();
    else restart();
  }
  function hide() {
    if (done) return;
    hiddenAt ??= Date.now();
    stop();
  }
  function show() {
    if (done || hiddenAt === null) return;
    const away = Date.now() - hiddenAt;
    hiddenAt = null;
    if (away >= timeoutMs) lock();
    else restart();
  }
  function visibility() {
    if (document.visibilityState === 'hidden') hide();
    else show();
  }
  function pageShow(event: PageTransitionEvent) {
    // Restored from the back/forward cache: treat it like the tab becoming visible again.
    if (event.persisted) show();
  }

  for (const event of ACTIVITY_EVENTS) window.addEventListener(event, activity, { capture: true, passive: true });
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', pageShow);
  if (document.visibilityState === 'hidden') hide();
  else restart();

  return () => {
    done = true;
    stop();
    for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, activity, { capture: true });
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', pageShow);
  };
}
