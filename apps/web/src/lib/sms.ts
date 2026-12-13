import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { addSmsTransactions } from './store';
import { KNOWN_SENDER_RE, parseSms, type ParsedSms } from '@money-tracker/shared';

interface SmsReaderPlugin {
  readHistory(opts: {
    senderPattern: string;
    sinceMs: number;
    limit: number;
  }): Promise<{ messages: { sender: string; body: string; date: number }[] }>;
  startListening(opts: { senderPattern: string }): Promise<void>;
  stopListening(): Promise<void>;
  drainPending(): Promise<{ messages: { sender: string; body: string; date: number }[] }>;
  addListener(event: 'smsArrived', cb: () => void): Promise<PluginListenerHandle>;
}

const SmsReader = registerPlugin<SmsReaderPlugin>('SmsReader');

/** SMS capture only exists in the Android app. On web and iPhone this returns false. */
export const smsSupported = () => Capacitor.getPlatform() === 'android';

export interface SmsScanResult {
  parsed: (ParsedSms & { occurredAt: string })[];
  needsReview: number;
}

/** Reads bank SMS on the device and returns extracted fields only. Raw text is dropped here. */
export async function scanSmsHistory(sinceMs: number): Promise<SmsScanResult> {
  const { messages } = await SmsReader.readHistory({
    senderPattern: KNOWN_SENDER_RE.source,
    sinceMs,
    limit: 2000,
  });
  return parseMessages(messages);
}

function parseMessages(messages: { sender: string; body: string; date: number }[]): SmsScanResult {
  const result: SmsScanResult = { parsed: [], needsReview: 0 };
  for (const m of messages) {
    const r = parseSms(m.sender, m.body);
    if (r.status === 'parsed') {
      result.parsed.push({ ...r.txn, occurredAt: new Date(m.date).toISOString() });
    } else if (r.status === 'review') {
      result.needsReview++;
    }
  }
  return result;
}

/* ---------- live capture ---------- */

const FLAG = 'ww.smsCapture';
const LAST_SCAN = 'ww.smsLastScan';
const DAY = 86_400_000;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode: capture just will not persist */
  }
};

export const smsCaptureOn = () => smsSupported() && read(FLAG) === '1';

export interface CaptureResult {
  added: number;
  needsReview: number;
}

/** Saves what is in the scan result. Messages that could not be read are counted, never dropped silently. */
async function save(r: SmsScanResult): Promise<CaptureResult> {
  return { added: await addSmsTransactions(r.parsed), needsReview: r.needsReview };
}

/** Collects bank messages that arrived while the app was closed or just now. */
export async function drainSms(): Promise<CaptureResult> {
  const { messages } = await SmsReader.drainPending();
  if (messages.length === 0) return { added: 0, needsReview: 0 };
  return save(parseMessages(messages));
}

/** Turns capture on: asks for permission, imports the last 30 days once, then listens for new messages. */
export async function enableSmsCapture(): Promise<CaptureResult> {
  await SmsReader.startListening({ senderPattern: KNOWN_SENDER_RE.source });
  write(FLAG, '1');
  const since = Number(read(LAST_SCAN)) || Date.now() - 30 * DAY;
  write(LAST_SCAN, String(Date.now()));
  const first = await save(await scanSmsHistory(since));
  const rest = await drainSms();
  return { added: first.added + rest.added, needsReview: first.needsReview + rest.needsReview };
}

export async function disableSmsCapture(): Promise<void> {
  write(FLAG, null);
  await SmsReader.stopListening();
}

/**
 * Keeps capture running while the app is open: collects on start, when a message arrives and when the
 * app comes back to the front. Returns a function that stops listening.
 */
export function watchSms(onResult: (r: CaptureResult) => void): () => void {
  if (!smsSupported()) return () => {};
  let off = false;
  const collect = () => {
    if (off || !smsCaptureOn()) return;
    void drainSms()
      .then((r) => (r.added > 0 || r.needsReview > 0) && onResult(r))
      .catch(() => undefined);
  };
  const onVisible = () => document.visibilityState === 'visible' && collect();
  document.addEventListener('visibilitychange', onVisible);
  let handle: PluginListenerHandle | undefined;
  void SmsReader.addListener('smsArrived', collect).then((h) => {
    handle = h;
    if (off) void h.remove();
  });
  collect();
  return () => {
    off = true;
    document.removeEventListener('visibilitychange', onVisible);
    void handle?.remove();
  };
}
