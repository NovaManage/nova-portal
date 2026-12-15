/**
 * Home: "Needs you today" across every module this person can open, and a few figures for
 * the month. Read with the person's own session, so permissions and property limits apply
 * exactly as on each module's own page; each part is read only when the person can open
 * that area. The rules (what is late, what needs action) are each module's own, imported
 * from where the module's pages take them, so Home never counts differently. Server only.
 */
import { holds } from '@/lib/permissions/server';
import { todayNY } from '@/lib/dates';
import { daysPast, nextProcessing } from '@/lib/next-processing';

export type QueueItem = {
  module: string;
  title: string;
  line?: string;
  /** Days late (>0) or days left (<=0): sorts the queue and words the badge. */
  late?: number | null;
  badge?: string;
  tone?: 'stop' | 'warn' | 'neutral';
  state: 'blocked' | 'attention' | 'todo';
  count?: number;
  href: string;
  go: string;
  /** Someone else has it (a broker, the approver): listed under "Waiting on others". */
  waiting?: boolean;
};
export type MonthFigure = { module: string; label: string; value: string; sub?: string; meter?: number; mono?: boolean; word?: boolean };

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const md = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const plural = (n: number, w: string, ws?: string) => `${n} ${n === 1 ? w : (ws ?? w + 's')}`;
const lateBadge = (late: number) => (late > 0 ? `${plural(late, 'day')} late` : late === 0 ? 'Due today' : `${plural(-late, 'day')} left`);
const money0 = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export async function homeQueue(sb: any, perms: Record<string, string>, granted: string[]): Promise<{ items: QueueItem[]; figures: MonthFigure[] }> {
  const today = todayNY();
  const items: QueueItem[] = [];
  const figures: MonthFigure[] = [];
  const jobs: Array<Promise<void>> = [];

  /* ------------------------------------------------------------ Insurance */
  /* Home lists what each module's overview lists, by that overview's own parts (owner's rule 2). */
  if (granted.includes('insurance') && holds(perms, 'insurance.overview.queue')) {
    jobs.push((async () => {
      /* Someone limited to certain properties: the same questions about their part of each
         policy (lib/insurance-part), every figure from their own rows. */
      const { insurancePart } = await import('@/lib/insurance-part');
      const part = await insurancePart(sb, 'insurance.policies');
      if (part) return insurancePartQueue(sb, perms, part, today, items, figures);
      const [notices, gaps, cal, drafts, live] = await Promise.all([
        sb.from('v_open_notices').select('policy_id, policy_number, policy_type, property, kind, due_on, deadline_date').order('due_on', { nullsFirst: false }),
        holds(perms, 'insurance.overview.queue') ? sb.from('v_coverage_gaps').select('policy_id, policy_number, being_shopped, days_lapsed') : Promise.resolve({ data: [] }),
        holds(perms, 'insurance.overview.queue') ? sb.from('v_renewal_calendar').select('policy_id, policy_number, days_to_expiry, renewal_recorded, expiration_date') : Promise.resolve({ data: [] }),
        // A past policy, for the record, is a draft that never goes live: not one to finish (lib/past-policy).
        sb.from('policies_seen').select('id', { count: 'exact', head: true }).eq('is_draft', true).eq('record_only', false),
        sb.from('v_policy_list').select('total_premium, effective_status, is_draft'),
      ]);
      for (const n of (notices.data ?? []) as any[]) {
        const due = n.due_on ?? n.deadline_date;
        if (!due) continue;
        const late = days(due, today);
        if (late < -14) continue; // further off than two weeks: on the policy, not today's list
        items.push({
          module: 'insurance', late,
          title: late > 0 ? `${cap(n.kind)} notice past its answer date` : `${cap(n.kind)} notice to answer`,
          line: [n.policy_type, n.policy_number, n.property, `answer by ${md(due)}`].filter(Boolean).join(' · '),
          badge: lateBadge(late), tone: late >= 0 ? 'stop' : 'warn', state: late > 0 ? 'blocked' : 'attention',
          href: `/policies/${n.policy_id}`, go: 'Open the notice',
        });
      }
      const lapsed = ((gaps.data ?? []) as any[]).filter((g) => !g.being_shopped);
      if (lapsed.length) items.push({
        module: 'insurance', late: Math.max(...lapsed.map((g) => Number(g.days_lapsed ?? 0))),
        title: `${plural(lapsed.length, 'policy', 'policies')} expired with no renewal recorded`,
        line: lapsed.slice(0, 3).map((g) => g.policy_number).join(', '),
        badge: `${plural(Math.max(...lapsed.map((g) => Number(g.days_lapsed ?? 0))), 'day')} lapsed`, tone: 'stop', state: 'blocked',
        count: lapsed.length, href: '/renewals', go: 'See the renewals',
      });
      const soon = ((cal.data ?? []) as any[]).filter((r) => !r.renewal_recorded && r.days_to_expiry != null && r.days_to_expiry >= 0 && r.days_to_expiry <= 40);
      if (soon.length) {
        const next = soon.sort((a, b) => a.days_to_expiry - b.days_to_expiry)[0];
        items.push({
          module: 'insurance', late: -next.days_to_expiry,
          title: `${plural(soon.length, 'renewal')} to start: expiring within 40 days`,
          line: `Next: ${next.policy_number}, expires ${md(next.expiration_date)}`,
          badge: `${plural(next.days_to_expiry, 'day')}`, tone: 'warn', state: 'attention', count: soon.length,
          href: '/renewals', go: 'Start renewals',
        });
      }
      const d = drafts.count ?? 0;
      if (d) items.push({
        module: 'insurance', late: null, title: `${plural(d, 'draft policy', 'draft policies')} to finish`,
        line: 'Drafts post no accruals until they are complete.', tone: 'neutral', state: 'todo', count: d,
        href: '/policies?show=draft', go: 'Finish drafts',
      });
      const rows = (live.data ?? []) as any[];
      const inForce = rows.filter((r) => !r.is_draft && r.effective_status === 'in force');
      // A premium is Policies › Money and accruals, whichever page shows it (security review H2).
      if (holds(perms, 'insurance.overview.cost') && holds(perms, 'insurance.policies.money')) {
        figures.push({ module: 'insurance', label: 'Insurance · premium in force', mono: true,
          value: money0(inForce.reduce((t, r) => t + Number(r.total_premium ?? 0), 0)),
          // "Live" is a policy that is not a draft (the Overview and the menu); these are the ones in force.
          sub: `${plural(inForce.length, 'policy', 'policies')} in force · ${plural(d, 'draft')} to finish` });
      }
    })());
  }

  /* -------------------------------------------------------------- Payroll */
  if (granted.includes('payroll') && holds(perms, 'payroll.overview.runs')) {
    jobs.push((async () => {
      /* Someone limited to certain properties can't work a run (it is read only for them): they
         get only when the next one is processed, from the runs' dates (lib/payroll-part). */
      const { runsPart } = await import('@/lib/payroll-part');
      const part = await runsPart(sb);
      const { data: open } = part ? { data: part.filter((r) => r.status !== 'closed') }
        : await sb.from('payroll_runs')
          .select('id, run_type, status, payroll_periods(starts_on, ends_on, process_on)').neq('status', 'closed');
      for (const r of (part ? [] : open ?? []) as any[]) {
        const p = r.payroll_periods;
        const proc = p?.process_on ?? null;
        const late = daysPast(proc, today);
        items.push({
          module: 'payroll', late,
          title: `${r.run_type === 'regular' ? 'Pay run' : 'Commission run'}${p ? ` ${md(p.starts_on)} – ${md(p.ends_on)}` : ''} is ${late != null && late > 0 ? 'late' : 'open'}`,
          line: proc ? `Process by ${new Date(`${proc}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' })}` : 'No process date set',
          badge: late == null ? undefined : lateBadge(late), tone: late != null && late >= 0 ? 'stop' : 'warn',
          state: late != null && late > 0 ? 'blocked' : 'attention', href: `/payroll/runs/${r.id}`, go: 'Continue the run',
        });
      }
      /* "Next processing" is the next date still to come. A run already past its date is not
         next: it is late, and the queue above says so ("1 day late"); the figure counts it under
         the date instead of showing yesterday as the next one. */
      const { next, past } = nextProcessing(((open ?? []) as any[]).map((r) => r.payroll_periods?.process_on), today);
      const runsOpen = plural((open ?? []).length, 'run');
      figures.push({ module: 'payroll', label: 'Payroll · next processing', word: true, value: next
        ? new Date(`${next}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
        : (open ?? []).length ? 'None scheduled' : 'No run open',
        sub: past ? `${runsOpen} open · ${past} past ${past === 1 ? 'its' : 'their'} date` : `${runsOpen} open` });
    })().catch(() => { /* a payroll read that fails leaves Home's other modules standing */ }));
  }

  /* ---------------------------------------------------------- Collections */
  if (granted.includes('collections') && holds(perms, 'collections.today.work')) {
    jobs.push((async () => {
      const { loadSettings } = await import('@/lib/collections-run');
      const { casesToday, expiresOn } = await import('@/lib/collections');
      const s = await loadSettings(sb);
      const [{ data: cases }, { data: latest }] = await Promise.all([
        sb.from('collections_cases_seen').select('*').eq('status', 'open'),
        sb.from('collections_cycles').select('id, month, pulled_at').order('month', { ascending: false }).limit(2),
      ]);
      // The latest month's runs: the 15th's review and the Section 8 run.
      const cycles = (latest ?? []).filter((c: any) => c.month === latest?.[0]?.month);
      const cycle = cycles[0] ?? null;
      /* The same sorting Collections today lists and the menu counts (lib/collections casesToday):
         every group the page shows is an item here, so Home never says less than the page (SH-01). */
      // Whether SSN and date of birth are on file only with Cases › Tenant identity (lib/collections-parts).
      const { caseAsSeen } = await import('@/lib/collections-parts');
      const seen = ((cases ?? []) as any[]).map((c) => caseAsSeen(c, { ...perms, 'collections.cases.balances': 'view' }));
      const { open, overdue, dueToday, stipDue: stip, expiring, evictionLow } = casesToday(seen, s, today);
      if (overdue.length) {
        const o = overdue[0];
        const late = o.n.due ? days(o.n.due, today) : 1;
        items.push({ module: 'collections', late, count: overdue.length,
          title: `${plural(overdue.length, 'case has', 'cases have')} a late next step`.replace(/^1 case has/, '1 case has'),
          line: `Oldest: ${o.c.name}, ${o.c.property_short ?? ''} ${o.c.unit ?? ''} · ${o.n.text}`.replace(/\s+/g, ' '),
          badge: lateBadge(late), tone: 'stop', state: 'blocked', href: '/collections', go: 'Work the list' });
      }
      // An eviction date close by on a small balance: reach the tenant first (owner, Nov 30 2026).
      if (evictionLow.length) {
        const first = evictionLow.map((x) => (x.c as any).court.eviction_on as string).sort()[0];
        items.push({ module: 'collections', late: days(first, today), count: evictionLow.length,
          title: `${plural(evictionLow.length, 'eviction')} soon on a balance of $1,800 or less`, line: evictionLow.slice(0, 3).map((x) => x.c.name).join(', '),
          badge: `Eviction ${md(first)}`, tone: 'warn', state: 'attention', href: '/collections', go: 'Open Today' });
      }
      if (dueToday.length) items.push({ module: 'collections', late: 0, count: dueToday.length,
        title: `${plural(dueToday.length, 'case step', 'case steps')} due today`, line: dueToday.slice(0, 3).map((x) => x.c.name).join(', '),
        badge: 'Due today', tone: 'warn', state: 'attention', href: '/collections', go: 'Open Today' });
      if (stip.length) items.push({ module: 'collections', late: 1, count: stip.length,
        title: `${plural(stip.length, 'stipulation payment')} not in Rent Manager`, line: stip.slice(0, 3).map((x) => x.c.name).join(', '),
        badge: 'Missed', tone: 'stop', state: 'blocked', href: '/collections/court', go: 'See stipulations' });
      if (expiring.length) {
        const first = expiring.map((x) => expiresOn(x.c.served_on, s)!).sort()[0];
        items.push({ module: 'collections', late: days(first, today), count: expiring.length,
          title: `${plural(expiring.length, 'NTQ', 'NTQs')} running out within two weeks`, line: 'Send to the attorney or let it go.',
          badge: `Runs out ${md(first)}`, tone: 'warn', state: 'attention', href: '/collections', go: 'Open Today' });
      }
      // A missing SSN or date of birth and a paid case are not Collections' work items (owner, Nov 2026).
      if (cycle) {
        const { count } = await sb.from('collections_reviews').select('id', { count: 'exact', head: true }).in('cycle_id', cycles.map((c: any) => c.id)).is('decision', null).is('left_on', null).eq('in_case', false);
        if (count) items.push({ module: 'collections', late: null, count,
          title: `${plural(count, 'tenant')} to decide in the monthly review`,
          line: cycle.pulled_at ? `Read from Rent Manager ${md(String(cycle.pulled_at).slice(0, 10))}` : undefined,
          tone: 'neutral', state: 'todo', href: '/collections/review', go: 'Open the review' });
      }
      const { withAttorney } = await import('@/lib/collections');
      const atty = open.filter((x) => withAttorney(x.c)).length;
      figures.push({ module: 'collections', label: 'Collections · open cases', value: `${open.length}`,
        sub: `${open.length - atty} NTQ · ${atty} with the attorney`, mono: true });
    })().catch(() => {}));
  }

  /* ----------------------------------------------------------- Compliance */
  if (granted.includes('compliance') && holds(perms, 'compliance.today.move_outs')) {
    jobs.push((async () => {
      /* "Needs action" by the one rule Move-outs, Today and the menu use (CMP-02), hand-linked
         inspections judged by their own state. */
      const { complianceNeeds } = await import('@/lib/compliance-data');
      const { rows, act, none, unassigned, overdue, settings } = await complianceNeeds(sb);
      const dd = settings.inspect_days;
      if (act) items.push({ module: 'compliance', late: overdue ? 1 : 0, count: act,
        title: `${plural(act, 'move-out needs', 'move-outs need')} action`,
        line: [none && `${none} not in AppWork`, unassigned && `${unassigned} not assigned`, overdue && `${overdue} overdue`].filter(Boolean).join(' · '),
        badge: overdue ? `${overdue} overdue` : undefined, tone: overdue ? 'stop' : 'warn', state: overdue ? 'blocked' : 'attention',
        href: '/compliance/move-outs?show=action', go: 'See move-outs' });
      const done = rows.filter((r) => r.status.state === 'done');
      const onTime = done.filter((r) => r.status.onTime).length;
      figures.push({ module: 'compliance', label: `Compliance · inspected within ${dd} days`,
        value: `${done.length ? Math.round((onTime / done.length) * 100) : 0}%`, mono: true,
        meter: done.length ? (onTime / done.length) * 100 : 0, sub: `${plural(rows.length, 'move-out')} in the last 60 days` });
    })().catch(() => {}));
  }

  /* City violations and Section 8 failed inspections (owner, Dec 9 2026): late cases, repairs with no work
     order, and letters read and waiting for a person. Row level security keeps them to their properties. */
  if (granted.includes('compliance') && holds(perms, 'compliance.today.violations')) {
    jobs.push((async () => {
      const { loadCases } = await import('@/lib/compliance-violations-data');
      const open = await loadCases(sb, todayNY(), { open: true });
      const late = open.filter((c) => c.late).length;
      const order = open.filter((c) => c.stage === 'needs_order').length;
      const { count: letters } = await sb.from('compliance_vio_docs').select('id', { count: 'exact', head: true }).eq('status', 'read');
      if (late || order) items.push({ module: 'compliance', late: late ? 1 : 0, count: late + order,
        title: late ? `${plural(late, 'violation case is', 'violation cases are')} late` : `${plural(order, 'violation case needs', 'violation cases need')} a work order`,
        line: [late && order ? `${order} need a work order` : null, `${open.length} open`].filter(Boolean).join(' · '),
        badge: late ? `${late} late` : undefined, tone: late ? 'stop' : 'warn', state: late ? 'blocked' : 'attention',
        href: `/compliance/violations?show=${late ? 'late' : 'order'}`, go: 'See the cases' });
      if (letters) items.push({ module: 'compliance', late: null, count: letters,
        title: `${plural(letters, 'violation letter')} read and waiting to be checked`, tone: 'neutral', state: 'todo',
        href: '/compliance/violations/letters', go: 'Check them' });
      /* A finished work order that did not settle every repair (owner, Dec 14 2026): the person who follows
         the case is asked, and so is everyone when nobody follows it. */
      const { data: u } = await sb.auth.getUser();
      const mine = open.filter((c) => c.toSet > 0 && (!c.follow_by || c.follow_by === u?.user?.id));
      const toSet = mine.reduce((t, c) => t + c.toSet, 0);
      if (toSet) items.push({ module: 'compliance', late: null, count: toSet,
        title: `${plural(toSet, 'repair needs', 'repairs need')} your word after the work order`,
        line: `The technician’s notes did not settle ${toSet === 1 ? 'it' : 'them'}, on ${plural(mine.length, 'case')}`, tone: 'warn', state: 'attention',
        href: mine.length === 1 ? `/compliance/violations/${mine[0].id}` : '/compliance/violations?show=toset', go: 'Set them' });
      /* A citation for a missed due date while the work isn't finished: appeal within the days set on Setup;
         and a case to call the inspector or agency about (owner, Dec 14 2026). */
      const appeal = open.filter((c) => c.appeal?.state === 'to_file' && (!c.follow_by || c.follow_by === u?.user?.id));
      if (appeal.length) {
        const first = appeal.map((c) => c.appeal!.due!).sort()[0];
        items.push({ module: 'compliance', late: appeal.some((c) => c.appeal!.late) ? 1 : 0, count: appeal.length,
          title: `${plural(appeal.length, 'citation')} to appeal`, line: `The work isn’t finished; the first is due ${new Date(`${first}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`, tone: 'stop', state: 'blocked',
          href: appeal.length === 1 ? `/compliance/violations/${appeal[0].id}` : '/compliance/violations?show=appeal', go: 'See them' });
      }
      const call = open.filter((c) => c.call && (!c.follow_by || c.follow_by === u?.user?.id));
      if (call.length) items.push({ module: 'compliance', late: null, count: call.length,
        title: `${plural(call.length, 'violation case')} to call for the re-inspection`, line: 'The work is done, or the inspector hasn’t come or set a date', tone: 'warn', state: 'attention',
        href: call.length === 1 ? `/compliance/violations/${call[0].id}` : '/compliance/violations?show=tocall', go: 'See them' });
    })().catch(() => {}));
  }

  /* -------------------------------------------------------------- Leasing */
  /* What is waiting on the team, by the one count Leasing today and the menu use (lib/leasing-data
     leasingWaiting): Home used to count leads at "new" plus every lead with a message waiting, so it
     could disagree with Today (sweep, Dec 15 2026). One row per kind of work, each opening Leads filtered to it. */
  if (granted.includes('leasing') && holds(perms, 'leasing.today.queue')) {
    jobs.push((async () => {
      const { leasingWaiting } = await import('@/lib/leasing-data');
      const { TODO_KINDS } = await import('@/lib/leasing-contacts-core');
      const { byKind } = await leasingWaiting(sb);
      for (const k of TODO_KINDS) {
        const c = byKind.get(k.key);
        if (!c?.n) continue;
        items.push({ module: 'leasing', late: c.late ? 0 : null, count: c.n, title: k.title, line: k.line,
          badge: c.late ? `${c.late} ${k.key === 'result' ? 'overdue' : 'late'}` : undefined,
          tone: c.late ? 'stop' : 'warn', state: c.late ? 'blocked' : 'attention',
          href: `/leasing/leads?todo=${k.key}`, go: 'See them' });
      }
    })().catch(() => {}));
  }

  /* ------------------------------------------------------------ Inventory */
  /* What needs someone, by the one rule Inventory today and the menu use (lib/inventory-data inventoryNeeds). */
  if (granted.includes('inventory') && holds(perms, 'inventory.today.queue')) {
    jobs.push((async () => {
      const { inventoryNeeds } = await import('@/lib/inventory-data');
      const sees = (part: string) => holds(perms, part);
      const n = await inventoryNeeds(sb, sees);
      const stopped = sees('inventory.billing.runs') ? n.toPost.filter((r) => r.status === 'stopped').length : 0;
      const failed = sees('inventory.billing.runs') ? n.posts.filter((x: any) => x.state !== 'waiting_check').length : 0;
      if (n.total) items.push({ module: 'inventory', late: stopped || failed ? 0 : null, count: n.total,
        title: `${plural(n.total, 'thing needs', 'things need')} someone in Inventory`,
        line: [sees('inventory.billing.runs') && n.toPost.length && plural(n.toPost.length, 'run') + ' to post',
          sees('inventory.billing.runs') && n.posts.length && plural(n.posts.length, 'Rent Manager posting') + ' to settle',
          sees('inventory.purchases.purchases') && n.docs.length && plural(n.docs.length, 'document') + ' to check',
          sees('inventory.appliances.appliances') && n.flags.length + n.stale.length && plural(n.flags.length + n.stale.length, 'appliance') + ' to sort out',
          sees('inventory.stock.stock') && n.low.length && plural(n.low.length, 'item') + ' running low'].filter(Boolean).join(' · '),
        badge: stopped || failed ? `${stopped + failed} blocked` : undefined,
        tone: stopped || failed ? 'stop' : 'warn', state: stopped || failed ? 'blocked' : 'attention',
        href: '/inventory', go: 'Open Inventory today' });
    })().catch(() => {}));
  }

  await Promise.all(jobs);
  // Most urgent first: the latest late, then today, then soonest, then work with no date.
  items.sort((a, b) => (b.late ?? -999) - (a.late ?? -999));
  const order = ['insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory'];
  figures.sort((a, b) => order.indexOf(a.module) - order.indexOf(b.module));
  return { items, figures };
}

/** Home's Insurance part for someone limited to certain properties: their notices, renewals and premium only. */
async function insurancePartQueue(sb: any, perms: Record<string, string>, part: import('@/lib/insurance-part').InsurancePart,
  today: string, items: QueueItem[], figures: MonthFigure[]) {
  const { partByProperty, sumCents, fromCents } = await import('@/lib/permissions/scope-part');
  const { data: notices } = await sb.from('policy_notices').select('id, policy_id, property_id, kind, deadline_date, extended_to, properties(name)')
    .is('resolved_at', null);
  for (const n of partByProperty((notices ?? []) as any[], part.scope)) {
    const due = n.extended_to ?? n.deadline_date;
    if (!due) continue;
    const late = days(due, today);
    if (late < -14) continue;
    items.push({ module: 'insurance', late,
      title: late > 0 ? `${cap(n.kind)} notice past its answer date` : `${cap(n.kind)} notice to answer`,
      line: [n.properties?.name, `answer by ${md(due)}`].filter(Boolean).join(' · '),
      badge: lateBadge(late), tone: late >= 0 ? 'stop' : 'warn', state: late > 0 ? 'blocked' : 'attention',
      href: `/policies/${n.policy_id}`, go: 'Open the policy' });
  }
  const live = part.policies.filter((p) => !p.is_draft && ['in force', 'upcoming'].includes(p.effective_status));
  if (holds(perms, 'insurance.overview.queue')) {
    const soon = live.filter((p) => !p.has_successor).map((p) => ({ p, d: days(today, p.expiration_date) }))
      .filter((x) => x.d >= 0 && x.d <= 40).sort((a, b) => a.d - b.d);
    if (soon.length) items.push({ module: 'insurance', late: -soon[0].d,
      title: `${plural(soon.length, 'renewal')} at your properties: expiring within 40 days`,
      line: `Next: ${soon[0].p.policy_number}, expires ${md(soon[0].p.expiration_date)}`,
      badge: plural(soon[0].d, 'day'), tone: 'warn', state: 'attention', count: soon.length, href: '/renewals', go: 'See renewals' });
  }
  if (holds(perms, 'insurance.overview.cost') && holds(perms, 'insurance.policies.money')) {
    const inForce = live.filter((p) => p.effective_status === 'in force');
    figures.push({ module: 'insurance', label: 'Insurance · premium in force at your properties', mono: true,
      value: money0(fromCents(sumCents(inForce, (p) => p.total_premium))),
      sub: `${plural(inForce.length, 'policy', 'policies')} in force · your properties’ share` });
  }
}

function cap(s: string | null | undefined) { return s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : 'Carrier'; }
