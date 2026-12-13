import { useState } from 'react';
import { Check, Inbox, X } from 'lucide-react';
import { CategoryTile, EmptyState, NativeSelect } from '@/components/kit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { accountName } from '@/lib/categories';
import type { LocalTransaction } from '@/lib/db';
import { rupees, shortDate, timeOf } from '@/lib/format';
import { reviewCategories, reviewCategory, suspectedDuplicate } from '@/lib/review';
import type { Snapshot } from '@/lib/snapshot';
import { acceptReview, deleteTransaction, restoreTransaction } from '@/lib/store';
import { useToast } from '@/lib/toast';

export function ReviewCard({ t, match }: { t: LocalTransaction; match?: LocalTransaction }) {
  const toast = useToast();
  const [picked, setPicked] = useState<string>();
  const cat = reviewCategory(t.type, picked ?? t.categoryId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const matchDate = match && new Date(match.occurredAt);

  async function resolve(reject: boolean) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (reject) {
        if (await deleteTransaction(t.id)) toast('Capture rejected', () => void restoreTransaction(t.id));
      } else {
        await acceptReview(t.id, cat);
      }
    } catch {
      setError('Could not save your review. Try again.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card p-4 @lg:p-5">
      <div className="flex items-start gap-3">
        <CategoryTile id={cat} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{t.merchant ?? 'Unknown merchant'}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            {accountName(t.accountId)} · {timeOf(new Date(t.occurredAt))}
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
              {t.source === 'SMS' ? 'SMS' : t.source === 'EMAIL' ? 'Email' : t.source === 'SCAN' ? 'Scan' : 'Added'}
            </Badge>
          </p>
        </div>
        <p className="text-lg font-semibold tabular-nums">{rupees(t.amountPaise)}</p>
      </div>
      {match && matchDate ? (
        <p className="mt-4 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Possible duplicate</span>
          {' · '}{match.merchant ?? accountName(match.accountId)} · {shortDate(matchDate)} at {timeOf(matchDate)}.
          {' '}Confirm if this is a separate transaction.
        </p>
      ) : (
        <p className="mt-4 text-xs text-muted-foreground">Check the category and confirm, or reject this capture.</p>
      )}
      <label className="mt-3 block">
        <span className="sr-only">Category</span>
        <NativeSelect value={cat} disabled={saving} onChange={(e) => setPicked(e.target.value)}>
          {reviewCategories(t.type).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button
          variant="outline"
          className="h-11 md:h-9"
          disabled={saving}
          onClick={() => void resolve(true)}
        >
          <X /> Reject
        </Button>
        <Button className="h-11 md:h-9" disabled={saving} onClick={() => void resolve(false)}>
          <Check /> Confirm
        </Button>
      </div>
    </section>
  );
}

export function Review({ s }: { s: Snapshot }) {
  return (
    <div className="@container flex flex-col gap-6">
      <PageHeader
        eyebrow={s.review.length ? `${s.review.length} waiting` : 'All clear'}
        title="Review"
        description="Anything the app is unsure about waits here. It is not counted in your totals until you confirm it, and nothing is ever dropped."
      />
      {s.review.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Inbox size={22} />}
            title="Nothing to review"
            body="Bank messages the app cannot read with confidence, and payments that look like duplicates, will wait here for you."
          />
        </Panel>
      ) : (
        <ul className="grid gap-4 @2xl:grid-cols-2">
          {s.review.map((t) => (
            <li key={t.id}>
              <ReviewCard t={t} match={suspectedDuplicate(t, s.transactions)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
