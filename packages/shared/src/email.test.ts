import { describe, expect, it } from 'vitest';
import { gmailQuery, parseBankEmail, toPlainText } from './index';

describe('bank email parser', () => {
  it('parses a card spend', () => {
    const r = parseBankEmail(
      'Transaction alert',
      'Rs. 1,250.50 was spent on your HDFC Bank Credit Card ending 4321 at SWIGGY on 12-11-2026. Ref No: 400123456789.',
    );
    expect(r.status).toBe('parsed');
    if (r.status === 'parsed') {
      expect(r.txn).toEqual({ type: 'EXPENSE', amountPaise: 125050, last4: '4321', merchant: 'SWIGGY', refNo: '400123456789' });
    }
  });

  it('parses a credit as income', () => {
    const r = parseBankEmail('Credit alert', 'INR 8,000.00 has been credited to your A/c XX9876 on 01-11-2026. UTR: SBIN0123456789.');
    expect(r.status).toBe('parsed');
    if (r.status === 'parsed') {
      expect(r.txn.type).toBe('INCOME');
      expect(r.txn.amountPaise).toBe(800000);
      expect(r.txn.last4).toBe('9876');
    }
  });

  it('reads html mail', () => {
    const html = '<html><style>.x{color:red}</style><body><p>₹&nbsp;85.00 debited from account <b>XX1111</b> to VPA canteen@upi.</p></body></html>';
    const r = parseBankEmail('UPI debit', html);
    expect(r.status).toBe('parsed');
    if (r.status === 'parsed') expect(r.txn.amountPaise).toBe(8500);
  });

  it('sends unclear direction to review instead of guessing', () => {
    const r = parseBankEmail('Update', 'Rs 500 debited, and a refund of Rs 500 credited to your account.');
    expect(r.status).toBe('review');
  });

  it('ignores otp, promos, failures and mail with no amount', () => {
    expect(parseBankEmail('OTP', 'Your OTP is 123456. Do not share.').status).toBe('ignored');
    expect(parseBankEmail('Offer', 'Get a pre-approved loan of Rs 5,00,000. Apply now').status).toBe('ignored');
    expect(parseBankEmail('Alert', 'Payment of Rs 300 failed due to insufficient balance').status).toBe('ignored');
    expect(parseBankEmail('Alert', 'Your account was debited. Visit the app for details.').status).toBe('ignored');
  });

  it('strips markup and limits length', () => {
    expect(toPlainText('<p>a</p><script>bad()</script> b')).toBe('a b');
    expect(toPlainText('x'.repeat(9000)).length).toBe(4000);
  });

  it('builds a query limited to bank domains', () => {
    const q = gmailQuery(1_700_000_000.9);
    expect(q).toContain('from:(hdfcbank.net');
    expect(q.endsWith('after:1700000000')).toBe(true);
  });
});
