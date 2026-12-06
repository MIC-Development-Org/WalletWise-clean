import { CategoryTile } from '@/components/kit';
import { category } from '@/lib/categories';
import { rupees, shortDate } from '@/lib/format';
import { MIN_COMPLETED_DAYS_FOR_COMPARISON, type CycleSpendingInsights } from '@/lib/snapshot';

const label = 'text-xs text-muted-foreground';
const amount = 'font-medium tabular-nums';
const summary = 'cursor-pointer underline-offset-4 hover:underline';

export function SpendingInsights({ insights, className }: { insights: CycleSpendingInsights; className: string }) {
  const { highestDays, highestCategories, completedDays, averageDailyPaise, dayTypeAverages } = insights;
  const peak = highestDays[0];
  const topCategory = highestCategories[0];
  const dates = highestDays.map((day) => shortDate(day.date) + (day.isToday ? ' (so far)' : '')).join(', ');
  const categories = (
    <ul className="flex flex-wrap gap-x-3 gap-y-1">
      {highestCategories.map((item) => (
        <li key={item.id} className="flex min-w-0 items-center gap-2">
          <CategoryTile id={item.id} size="sm" />
          <span className="font-medium">{category(item.id).name}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <section aria-labelledby="spending-insights-title" className={className}>
      <h2 id="spending-insights-title" className="text-sm font-semibold">Spending insights</h2>
      {peak && topCategory ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 text-sm @3xl:grid-cols-4">
          <div className="min-w-0">
            <dt className={label}>{highestDays.length > 1 ? 'Highest spending days' : 'Highest spending day'}</dt>
            <dd className="mt-1 space-y-1">
              <p className={amount}>{rupees(peak.paise)}{highestDays.length > 1 && ' each'}</p>
              {highestDays.length > 2 ? (
                <details className={label}>
                  <summary className={summary}>{highestDays.length} dates tied</summary>
                  <p className="mt-1">{dates}</p>
                </details>
              ) : <p className={label}>{dates}</p>}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={label}>{highestCategories.length > 1 ? 'Top categories (tie)' : 'Top category'}</dt>
            <dd className="mt-1 space-y-1">
              <p className={amount}>{rupees(topCategory.paise)}{highestCategories.length > 1 && ' each'}</p>
              <p className={label}>{Math.round(topCategory.pct)}% of cycle spending{highestCategories.length > 1 && ' each'}</p>
              {highestCategories.length > 2 ? (
                <details>
                  <summary className={summary}>{highestCategories.length} tied categories</summary>
                  <div className="mt-1">{categories}</div>
                </details>
              ) : categories}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={label}>Average daily spending</dt>
            <dd className="mt-1 space-y-1">
              {averageDailyPaise === null ? <p>Available after the first full day.</p> : (
                <>
                  <p className={amount}>{rupees(averageDailyPaise)}/day</p>
                  <p className={label}>{completedDays} completed {completedDays === 1 ? 'day' : 'days'}</p>
                </>
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={label}>Weekday vs weekend</dt>
            <dd className="mt-1 space-y-1">
              {dayTypeAverages ? (
                <>
                  <p>Weekdays <span className={amount}>{rupees(dayTypeAverages.weekday.averagePaise)}/day</span></p>
                  <p>Weekends <span className={amount}>{rupees(dayTypeAverages.weekend.averagePaise)}/day</span></p>
                  <p className={label}>{dayTypeAverages.weekday.days} weekdays · {dayTypeAverages.weekend.days} weekend days</p>
                </>
              ) : (
                <p>{completedDays < MIN_COMPLETED_DAYS_FOR_COMPARISON
                  ? 'Available after ' + MIN_COMPLETED_DAYS_FOR_COMPARISON + ' completed days.'
                  : 'No spending recorded on completed days.'}</p>
              )}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Insights appear after your first expense this cycle.</p>
      )}
    </section>
  );
}
