import { goalBody } from '@money-tracker/shared';
import { dayKey } from './format';

export const goalDetailsSchema = goalBody.pick({ name: true, targetPaise: true, deadline: true });

export function goalDeadlineError(deadline: string | null, existingDeadline: string | null, now: Date): string {
  if (!deadline) return '';
  if (!goalBody.shape.deadline.safeParse(deadline).success) return 'Enter a valid date';
  if (deadline !== existingDeadline && deadline < dayKey(now)) return 'Choose today or a future date';
  return '';
}
