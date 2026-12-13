import { rupeesToPaise } from './money';

/**
 * Bank alert emails. Like SMS rules this is data: add a bank by adding its sending domain.
 * Only mail from these domains is ever searched. Everything else in the inbox is never touched.
 * Domains are best effort and should be checked against a real alert from each bank.
 */
export const EMAIL_SENDER_DOMAINS = [
  'hdfcbank.net',
  'hdfcbank.bank.in',
  'icicibank.com',
  'alerts.sbi.co.in',
  'axisbank.com',
  'kotak.com',
] as const;

/** The Gmail search that finds bank alerts newer than a given time. */
export function gmailQuery(afterEpochSeconds: number): string {
  return `from:(${EMAIL_SENDER_DOMAINS.join(' OR ')}) after:${Math.floor(afterEpochSeconds)}`;
}

export interface ParsedEmail {
  type: 'EXPENSE' | 'INCOME';
  amountPaise: number;
  last4: string | null;
  merchant: string | null;
  refNo: string | null;
}

export type EmailParseResult =
  | { status: 'parsed'; txn: ParsedEmail }
  /** An amount was found but the direction or detail is unclear. Saved flagged, never counted until confirmed. */
  | { status: 'review'; txn: ParsedEmail; reason: string }
  | { status: 'ignored'; reason: string };

const MAX_TEXT = 4000;
const NOISE_RE = /\b(otp|one[- ]time password|verification code|statement is ready|offer|apply now|pre-?approved)\b/i;
const FAILED_RE = /\b(failed|declined|unsuccessful|reversed|insufficient|not processed)\b/i;
const DEBIT_RE = /\b(debited|spent|paid|withdrawn|purchase|sent|payment of)\b/i;
const CREDIT_RE = /\b(credited|received|deposited|refund(?:ed)?)\b/i;
const AMOUNT_RE = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i;
const LAST4_RES = [
  /(?:ending(?:\s+in|\s+with)?|a\/c(?:\s+no\.?)?|acct|account(?:\s+no\.?)?|card(?:\s+no\.?)?)\s*[:#-]?\s*(?:x+|\*+|\.\.+)?\s*(\d{4})\b/i,
  /\b(?:x{2,}|\*{2,})(\d{4})\b/i,
];
const REF_RE = /\b(?:ref(?:erence)?(?:\s*(?:no|number|id))?\.?|rrn|utr|txn\s*id|transaction\s*(?:id|no))\s*[:#-]?\s*([A-Za-z0-9]{6,22})\b/i;
const MERCHANT_RE = /\b(?:at|to|towards)\s+(?:vpa\s+)?([A-Za-z0-9][A-Za-z0-9 .&@_*'-]{1,38}?)(?=\s+(?:on|via|using|with|ref|upi|for|from|has)\b|[.,;]|$)/i;

/** Mail bodies arrive as HTML or plain text. This keeps only readable words, and is never stored. */
export function toPlainText(raw: string): string {
  return raw
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#8377;|&rupee;/gi, '₹')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT);
}

export function parseBankEmail(subject: string, body: string): EmailParseResult {
  const text = toPlainText(`${subject}. ${body}`);
  if (FAILED_RE.test(text)) return { status: 'ignored', reason: 'failed or reversed' };
  const debit = DEBIT_RE.test(text);
  const credit = CREDIT_RE.test(text);
  if (NOISE_RE.test(text) && !debit && !credit) return { status: 'ignored', reason: 'otp or promo' };
  if (!debit && !credit) return { status: 'ignored', reason: 'not a transaction' };

  const m = AMOUNT_RE.exec(text);
  const amount = m ? rupeesToPaise(m[1] ?? '') : null;
  if (amount === null || amount <= 0) return { status: 'ignored', reason: 'no amount' };

  let last4: string | null = null;
  for (const re of LAST4_RES) {
    last4 = re.exec(text)?.[1] ?? null;
    if (last4) break;
  }
  const txn: ParsedEmail = {
    type: credit && !debit ? 'INCOME' : 'EXPENSE',
    amountPaise: amount,
    last4,
    merchant: MERCHANT_RE.exec(text)?.[1]?.trim() || null,
    refNo: REF_RE.exec(text)?.[1] ?? null,
  };
  // Both directions mentioned, for example "debited ... refund credited". A person should decide.
  if (debit && credit) return { status: 'review', txn, reason: 'direction unclear' };
  return { status: 'parsed', txn };
}
