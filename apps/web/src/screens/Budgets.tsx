import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChartPie, Pencil, Plus, Target } from 'lucide-react';
import { AppDialog, CategoryTile, EmptyState, Field, NativeSelect, primaryAction } from '@/components/kit';
import { MoneyInput, parseAmount } from '@/components/MoneyInput';
import { Button } from '@/components/ui/button';
import { FilterPills } from '@/components/ui/filter-pills';
import { Input } from '@/components/ui/input';
import { Meter } from '@/components/ui/meter';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { category, EXPENSE_CATEGORIES } from '@/lib/categories';
import { dayKey, rupees, shortDate } from '@/lib/format';
import { goalDeadlineError } from '@/lib/goals';
import type { BudgetView, GoalView, Snapshot } from '@/lib/snapshot';
import { addGoal, addToGoal, editGoal, removeBudget, removeGoal, setBudget, subtractFromGoal, type GoalAdjustmentResult } from '@/lib/store';
import { cn } from '@/lib/utils';

const whole = (p: number) => rupees(Math.floor(p / 100) * 100);
const asInput = (paise: number) => String(paise / 100);

/* ---------- Budgets ---------- */

function BudgetDialog({ onClose, existing, taken }: { onClose: () => void; existing: BudgetView | null; taken: Set<string> }) {
  const options = EXPENSE_CATEGORIES.filter((c) => !taken.has(c.id) || c.id === existing?.categoryId);
  const [cat, setCat] = useState(existing?.categoryId ?? options[0]?.id ?? 'mess');
  const [amount, setAmount] = useState(existing ? asInput(existing.limitPaise) : '');
  const [touched, setTouched] = useState(false);
  const parsed = parseAmount(amount);

  return (
    <AppDialog open onClose={onClose} title={existing ? 'Edit budget' : 'New budget'} description="You get one alert each at 50%, 80% and 100% of this limit.">
      <form
        noValidate
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          if (parsed.paise === null) return;
          await setBudget(cat, parsed.paise);
          onClose();
        }}
      >
        <Field label="Category">
          {(id) => (
            <NativeSelect id={id} value={cat} disabled={!!existing} onChange={(e) => setCat(e.target.value)}>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <MoneyInput label="Limit per cycle" value={amount} onChange={setAmount} error={touched ? parsed.error : ''} autoFocus />
        <Button type="submit" className={primaryAction}>
          Save budget
        </Button>
        {existing && (
          <Button
            type="button"
            variant="destructive"
            className={primaryAction}
            onClick={async () => {
              await removeBudget(existing.id);
              onClose();
            }}
          >
            Remove budget
          </Button>
        )}
      </form>
    </AppDialog>
  );
}

function CycleBudgetDialog({ onClose, current }: { onClose: () => void; current: number }) {
  const [amount, setAmount] = useState(asInput(current));
  const [touched, setTouched] = useState(false);
  const parsed = parseAmount(amount);
  return (
    <AppDialog open onClose={onClose} title="Cycle budget" description="Safe to spend today is worked out from this.">
      <form
        noValidate
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          if (parsed.paise === null) return;
          await setBudget(null, parsed.paise);
          onClose();
        }}
      >
        <MoneyInput label="Total to spend this cycle" value={amount} onChange={setAmount} error={touched ? parsed.error : ''} autoFocus />
        <Button type="submit" className={primaryAction}>
          Save
        </Button>
      </form>
    </AppDialog>
  );
}

function BudgetsTab({ s }: { s: Snapshot }) {
  const [editing, setEditing] = useState<BudgetView | null>(null);
  const [creating, setCreating] = useState(false);
  const [overall, setOverall] = useState(false);
  const taken = new Set(s.budgets.map((b) => b.categoryId!));
  const allTaken = EXPENSE_CATEGORIES.every((c) => taken.has(c.id));

  return (
    <div className="grid gap-4 @3xl:grid-cols-[1fr_1.5fr] @3xl:items-start">
      <Panel
        title="Cycle budget"
        action={
          <Button variant="ghost" size="sm" onClick={() => setOverall(true)} aria-label="Edit cycle budget">
            <Pencil /> Edit
          </Button>
        }
        padded
      >
        <p className="text-4xl font-semibold tracking-tight tabular-nums">{whole(s.budgetPaise)}</p>
        <div className="mt-5">
          <Meter pct={s.usedPct} label="Cycle budget used" ticks />
          <p className="mt-2 text-xs text-muted-foreground">
            {whole(s.spentPaise)} spent · resets {shortDate(s.cycle.end)}
          </p>
        </div>
        <p className="mt-5 rounded-xl bg-muted/60 p-3.5 text-xs leading-relaxed text-muted-foreground">
          Alerts fire once at 50%, 80% and 100% of each budget, then stay quiet until the next cycle.
        </p>
      </Panel>

      <Panel
        title="By category"
        action={
          <Button variant="ghost" size="sm" disabled={allTaken} onClick={() => setCreating(true)}>
            <Plus /> Add
          </Button>
        }
      >
        {s.budgets.length === 0 ? (
          <EmptyState
            icon={<ChartPie size={22} />}
            title="No category budgets yet"
            body="Cap the things that usually run away, like canteen or fun."
            action={<Button onClick={() => setCreating(true)}>Add a budget</Button>}
          />
        ) : (
          <ul className="divide-y divide-border">
            {s.budgets.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => setEditing(b)} className="block w-full px-4 py-3.5 text-left transition-colors hover:bg-muted/50">
                  <span className="mb-2.5 flex items-center gap-3">
                    <CategoryTile id={b.categoryId!} size="sm" />
                    <span className="flex-1 text-sm font-medium">{category(b.categoryId!).name}</span>
                    <span className={cn('text-xs tabular-nums', b.pct >= 100 ? 'text-destructive' : 'text-muted-foreground')}>
                      {whole(b.spentPaise)} / {whole(b.limitPaise)}
                    </span>
                  </span>
                  <Meter pct={b.pct} label={`${category(b.categoryId!).name} budget used`} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {creating && <BudgetDialog onClose={() => setCreating(false)} existing={null} taken={taken} />}
      {editing && <BudgetDialog onClose={() => setEditing(null)} existing={editing} taken={taken} />}
      {overall && <CycleBudgetDialog onClose={() => setOverall(false)} current={s.budgetPaise} />}
    </div>
  );
}

/* ---------- Goals ---------- */

function goalSavingsText(goal: GoalView, today: string): string | null {
  if (goal.pct >= 100) return 'Goal reached';
  if (!goal.deadline || !goal.perDayPaise) return null;
  if (goal.deadline < today) return `${rupees(goal.perDayPaise)} left · Deadline passed`;
  if (goal.deadline === today) return `Set aside ${rupees(goal.perDayPaise)} today`;
  return `Set aside ${rupees(goal.perDayPaise)} a day`;
}

function GoalFormDialog({ onClose, goal, now }: { onClose: () => void; goal: GoalView | null; now: Date }) {
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal ? asInput(goal.targetPaise) : '');
  const deadlineInput = useRef<HTMLInputElement>(null);
  const [deadlineError, setDeadlineError] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const amount = parseAmount(target);
  const nameError = name.trim() === '' ? 'Give the goal a name' : '';
  const today = dayKey(now);
  // Keep existing overdue dates valid while the form checks any newly chosen date.
  const earliestDate = goal?.deadline && goal.deadline < today ? undefined : today;

  return (
    <AppDialog open onClose={onClose} title={goal ? 'Edit savings goal' : 'New savings goal'}>
      <form
        noValidate
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          setSaveError('');
          const deadlineField = deadlineInput.current;
          const deadline = deadlineField?.value || null;
          const dateError = deadlineField?.validity.badInput
            ? 'Enter a valid date'
            : goalDeadlineError(deadline, goal?.deadline ?? null, new Date());
          setDeadlineError(dateError);
          if (saving || nameError || amount.paise === null || dateError) return;

          setSaving(true);
          try {
            if (goal) {
              const saved = await editGoal(goal.id, { name, targetPaise: amount.paise, deadline });
              if (!saved) {
                setSaveError('This goal is no longer available.');
                return;
              }
            } else {
              await addGoal(name, amount.paise, deadline);
            }
            onClose();
          } catch {
            setSaveError('Could not save the goal. Try again.');
          } finally {
            setSaving(false);
          }
        }}
      >
        <Field label="What are you saving for?" error={touched ? nameError : ''}>
          {(id) => <Input id={id} autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Headphones" aria-invalid={touched && !!nameError} className="h-11 md:h-9" />}
        </Field>
        <MoneyInput label="Target amount" value={target} onChange={setTarget} error={touched ? amount.error : ''} />
        <Field label="Finish by (optional)" hint="We will work out how much to set aside each day." error={deadlineError}>
          {(id) => (
            <Input
              id={id}
              ref={deadlineInput}
              type="date"
              defaultValue={goal?.deadline ?? ''}
              min={earliestDate}
              onInput={() => setDeadlineError('')}
              aria-invalid={!!deadlineError}
              className="h-11 md:h-9"
            />
          )}
        </Field>
        {saveError && <p role="alert" className="text-xs text-destructive">{saveError}</p>}
        <Button type="submit" className={primaryAction} disabled={saving}>
          {goal ? 'Save changes' : 'Create goal'}
        </Button>
      </form>
    </AppDialog>
  );
}

const adjustmentErrors: Record<Exclude<GoalAdjustmentResult, 'applied'>, string> = {
  invalid_amount: 'Enter a valid amount.',
  unavailable: 'This goal is no longer available.',
  insufficient_savings: 'You can only subtract up to the amount saved.',
  limit_exceeded: 'That would exceed the maximum saved amount.',
};

function GoalDialog({ onClose, goal, now }: { onClose: () => void; goal: GoalView; now: Date }) {
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adjustmentError, setAdjustmentError] = useState('');
  const amount = parseAmount(input);
  const savings = goalSavingsText(goal, dayKey(now));

  if (editing) return <GoalFormDialog onClose={onClose} goal={goal} now={now} />;

  return (
    <AppDialog open onClose={onClose} title={goal.name}>
      <form
        noValidate
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          setAdjustmentError('');
          if (saving || amount.paise === null) return;
          const subtract = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'subtract';

          setSaving(true);
          try {
            const adjust = subtract ? subtractFromGoal : addToGoal;
            const result = await adjust(goal.id, amount.paise);
            if (result === 'applied') onClose();
            else setAdjustmentError(adjustmentErrors[result]);
          } catch {
            setAdjustmentError('Could not save the adjustment. Try again.');
          } finally {
            setSaving(false);
          }
        }}
      >
        <div>
          <div className="mb-2 flex justify-between text-sm">
            <span className="text-muted-foreground">Saved</span>
            <span className="tabular-nums">
              {rupees(goal.savedPaise)} / {rupees(goal.targetPaise)}
            </span>
          </div>
          <Meter pct={goal.pct} label={`${goal.name} saved`} tone="primary" />
          {savings && <p className={cn('mt-2 text-xs', goal.pct >= 100 ? 'text-primary' : 'text-muted-foreground')}>{savings}</p>}
        </div>
        <MoneyInput
          label="Amount"
          value={input}
          onChange={(value) => {
            setInput(value);
            setAdjustmentError('');
          }}
          error={adjustmentError || (touched ? amount.error : '')}
          autoFocus
        />
        <div className="grid grid-cols-2 gap-2">
          <Button type="submit" className={primaryAction} disabled={saving}>
            Add to goal
          </Button>
          <Button type="submit" value="subtract" variant="outline" className={primaryAction} disabled={saving}>
            Subtract savings
          </Button>
        </div>
        <Button type="button" variant="outline" className={primaryAction} disabled={saving} onClick={() => setEditing(true)}>
          <Pencil /> Edit goal
        </Button>
        <Button
          type="button"
          variant="destructive"
          className={primaryAction}
          disabled={saving}
          onClick={async () => {
            await removeGoal(goal.id);
            onClose();
          }}
        >
          Delete goal
        </Button>
      </form>
    </AppDialog>
  );
}

function GoalsTab({ s, creating, setCreating }: { s: Snapshot; creating: boolean; setCreating: (v: boolean) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const openGoal = s.goals.find((goal) => goal.id === openId);
  const today = dayKey(s.now);
  return (
    <div>
      {s.goals.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Target size={22} />}
            title="No goals yet"
            body="Saving for headphones, a trip home or a laptop? Set a target and we will tell you how much to put aside each day."
            action={<Button onClick={() => setCreating(true)}>Create a goal</Button>}
          />
        </Panel>
      ) : (
        <ul className="grid gap-4 @2xl:grid-cols-2">
          {s.goals.map((g) => {
            const savings = goalSavingsText(g, today);
            return (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(g.id)}
                  className="block w-full overflow-hidden rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:bg-muted/40"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-primary">
                      <Target className="h-5 w-5" />
                    </span>
                    <span className="text-xs text-muted-foreground">{g.deadline ? `By ${shortDate(new Date(`${g.deadline}T00:00:00`))}` : 'No deadline'}</span>
                  </span>
                  <span className="mt-4 block text-base font-semibold">{g.name}</span>
                  <span className="mt-1 block text-sm text-muted-foreground tabular-nums">
                    {rupees(g.savedPaise)} of {rupees(g.targetPaise)}
                  </span>
                  <span className="mt-4 block">
                    <Meter pct={g.pct} label={`${g.name} saved`} tone="primary" />
                  </span>
                  {savings && (
                    <span className={cn('mt-3 block text-xs', g.pct >= 100 ? 'text-primary' : 'text-muted-foreground')}>{savings}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {creating && <GoalFormDialog onClose={() => setCreating(false)} goal={null} now={s.now} />}
      {openGoal && <GoalDialog onClose={() => setOpenId(null)} goal={openGoal} now={s.now} />}
    </div>
  );
}

export function Budgets({ s }: { s: Snapshot }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'goals' ? 'goals' : 'budgets';
  const [creatingGoal, setCreatingGoal] = useState(false);
  const [creatingBudget, setCreatingBudget] = useState(false);
  const taken = new Set(s.budgets.map((b) => b.categoryId!));
  const allTaken = EXPENSE_CATEGORIES.every((c) => taken.has(c.id));

  return (
    <div className="@container flex flex-col gap-6">
      <PageHeader
        eyebrow={`Cycle ends ${shortDate(s.cycle.end)}`}
        title="Budgets & goals"
        description="Limits that warn you early, and savings you can see building."
        actions={
          tab === 'goals' ? (
            <Button onClick={() => setCreatingGoal(true)} className="h-9 gap-1.5 px-3.5">
              <Plus className="h-4 w-4" /> New goal
            </Button>
          ) : (
            <Button onClick={() => setCreatingBudget(true)} disabled={allTaken} className="h-9 gap-1.5 px-3.5">
              <Plus className="h-4 w-4" /> New budget
            </Button>
          )
        }
      />
      <FilterPills
        pills={[
          { id: 'budgets', label: 'Budgets', count: s.budgets.length },
          { id: 'goals', label: 'Goals', count: s.goals.length },
        ]}
        value={tab}
        onChange={(v) => setParams(v === 'goals' ? { tab: 'goals' } : {}, { replace: true })}
        className="w-fit"
      />
      {tab === 'budgets' ? <BudgetsTab s={s} /> : <GoalsTab s={s} creating={creatingGoal} setCreating={setCreatingGoal} />}
      {creatingBudget && tab === 'budgets' && <BudgetDialog onClose={() => setCreatingBudget(false)} existing={null} taken={taken} />}
    </div>
  );
}
