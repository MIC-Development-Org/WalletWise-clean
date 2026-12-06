import { describe, expect, it } from 'vitest';
import { allowanceWeeks, cycleFor } from './cycle';

describe('allowance weeks', () => {
  it('switches at local midnight on the eighth day of a custom cycle', () => {
    const lastInstant = new Date(2026, 11, 1, 23, 59, 59, 999);
    const nextInstant = new Date(2026, 11, 2);
    const weeks = allowanceWeeks(cycleFor(lastInstant, 25));

    expect(weeks.slice(0, 2)).toEqual([
      { start: new Date(2026, 10, 25), end: nextInstant, startOffset: 0, endOffset: 7 },
      { start: nextInstant, end: new Date(2026, 11, 9), startOffset: 7, endOffset: 14 },
    ]);
    const weekContaining = (date: Date) => weeks.findIndex(({ start, end }) => start <= date && date < end);
    expect(weekContaining(lastInstant)).toBe(0);
    expect(weekContaining(nextInstant)).toBe(1);
  });

  it('covers a cross-year cycle without gaps and clips the final week at the next allowance', () => {
    const cycle = cycleFor(new Date(2027, 0, 24, 23), 25);
    const weeks = allowanceWeeks(cycle);

    expect(weeks.map(({ start, end }) => [start, end])).toEqual([
      [new Date(2026, 11, 25), new Date(2027, 0, 1)],
      [new Date(2027, 0, 1), new Date(2027, 0, 8)],
      [new Date(2027, 0, 8), new Date(2027, 0, 15)],
      [new Date(2027, 0, 15), new Date(2027, 0, 22)],
      [new Date(2027, 0, 22), new Date(2027, 0, 25)],
    ]);
    expect(weeks.map(({ startOffset, endOffset }) => endOffset - startOffset)).toEqual([7, 7, 7, 7, 3]);
    expect(weeks.at(-1)?.end).toEqual(cycle.end);
  });

  it('includes a single-day final week in leap February', () => {
    const ordinary = allowanceWeeks(cycleFor(new Date(2027, 1, 28), 1));
    const leap = allowanceWeeks(cycleFor(new Date(2028, 1, 29), 1));

    expect(ordinary).toHaveLength(4);
    expect(ordinary.at(-1)?.end).toEqual(new Date(2027, 2, 1));
    expect(leap).toHaveLength(5);
    expect(leap.at(-1)).toEqual({
      start: new Date(2028, 1, 29),
      end: new Date(2028, 2, 1),
      startOffset: 28,
      endOffset: 29,
    });
  });

  it.each([
    { name: 'spring', start: new Date(2026, 2, 2), end: new Date(2026, 2, 9) },
    { name: 'fall', start: new Date(2026, 9, 28), end: new Date(2026, 10, 4) },
  ])('uses local midnights across the $name daylight-saving transition', ({ start, end }) => {
    const weeks = allowanceWeeks(cycleFor(start, start.getDate()));

    expect(weeks[0]).toEqual({ start, end, startOffset: 0, endOffset: 7 });
    expect(weeks[1]?.start).toEqual(end);
  });
});
