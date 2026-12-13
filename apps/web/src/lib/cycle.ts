import type { Cycle } from '@money-tracker/shared';
import { addDays } from './format';

// The cycle maths lives in the shared package, so the API and every client agree on it.
export {
  cycleFor,
  goalPerDay,
  previousCycle,
  runwayDate,
  safeToSpend,
  type Cycle,
} from '@money-tracker/shared';

const DAYS_PER_WEEK = 7;

/** Allowance-aligned local weeks. Dates and zero-based day offsets both have exclusive ends. */
export function allowanceWeeks({ start, daysTotal }: Pick<Cycle, 'start' | 'daysTotal'>) {
  return Array.from({ length: Math.ceil(daysTotal / DAYS_PER_WEEK) }, (_, index) => {
    const startOffset = index * DAYS_PER_WEEK;
    const endOffset = Math.min(startOffset + DAYS_PER_WEEK, daysTotal);
    return {
      start: addDays(start, startOffset),
      end: addDays(start, endOffset),
      startOffset,
      endOffset,
    };
  });
}
