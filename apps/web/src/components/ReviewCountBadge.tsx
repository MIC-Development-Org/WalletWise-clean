import { cn } from '@/lib/utils';

export function ReviewCountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;

  return (
    <>
      <span aria-hidden="true" className={cn('shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground tabular-nums', className)}>
        {count}
      </span>
      <span className="sr-only">{count} pending transaction {count === 1 ? 'review' : 'reviews'}</span>
    </>
  );
}
