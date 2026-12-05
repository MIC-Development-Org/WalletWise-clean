import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/db';
import { buildSnapshot } from '../lib/snapshot';
import { SpendingBars } from './charts';

describe('spending chart empty state', () => {
  it.each(['daily', 'weekly'] as const)('shows an empty message without chart marks or pace copy in %s view', (period) => {
    const snapshot = buildSnapshot({
      now: new Date(2026, 11, 10, 12),
      settings: { ...DEFAULT_SETTINGS, allowancePaise: 500_000, cycleStartDay: 25 },
      transactions: [],
      budgets: [],
      goals: [],
    });
    const html = renderToStaticMarkup(<SpendingBars snapshot={snapshot} period={period} />);

    expect(html).toContain('Nothing spent yet this cycle.');
    expect(html).not.toContain('recharts');
    expect(html).not.toContain('pace');
  });
});
