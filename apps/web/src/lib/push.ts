import { api, hasSession } from './api';

const KEY = 'ww.alerts';

const read = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};
const write = (on: boolean) => {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
};

/** Web Push needs a service worker and the Notification API. iPhone only has them in the Home Screen app. */
export const alertsSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const alertsOn = () => alertsSupported() && read() && Notification.permission === 'granted';

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const raw = atob((base64Url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type EnableResult = 'on' | 'denied' | 'signin' | 'unavailable';

/** Asks permission, subscribes this browser and registers it with the server. */
export async function enableAlerts(): Promise<EnableResult> {
  if (!alertsSupported()) return 'unavailable';
  if (!hasSession()) return 'signin';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  let key: string;
  try {
    key = (await api<{ publicKey: string }>('/push/key')).publicKey;
  } catch {
    return 'unavailable';
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return 'unavailable';
  await api('/push/subscribe', { method: 'POST', body: JSON.stringify({ kind: 'webpush', endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } }) });
  write(true);
  return 'on';
}

export async function disableAlerts(): Promise<void> {
  write(false);
  if (!alertsSupported()) return;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  await api('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => undefined);
  await sub.unsubscribe();
}
