/**
 * Each module's one-line state and its next action: shown at the top of the module's side
 * navigation and, all together, on Home. Counted only for modules the person can open:
 * counting rows for a module they can't see would be work thrown away.
 *
 * Read with the person's own session, so property limits and permissions apply as on any
 * page. Server only.
 */
import { todayNY } from '@/lib/dates';
import { holds } from '@/lib/permissions/server';
import type { RailPanel } from '@/components/Rail';

export async function modulePanels(supabase: any, perms: Record<string, string>, granted: string[]): Promise<Record<string, RailPanel>> {
  /* Each module is counted at the same time as the others, not one after another: they read
     nothing of each other's, and counted in turn they held up every page by the four added
     together (Nov 24 2026: 1–3 seconds before a page began). A module whose count fails leaves
     its status line empty rather than the whole menu. */
  const parts = await Promise.all([
    insurancePanel(supabase, perms, granted), payrollPanel(supabase, perms, granted),
    collectionsPanel(supabase, perms, granted), compliancePanel(supabase, perms, granted),
    leasingPanel(supabase, perms, granted), inventoryPanel(supabase, perms, granted),
  ].map((p) => p.catch(() => null)));
  const panels: Record<string, RailPanel> = {};
  for (const p of parts) if (p) panels[p[0]] = p[1];
  return panels;
}

type Panel = Promise<[string, RailPanel] | null>;

// One rail panel per module the person can actually open. Counting rows for a
// module nobody in this session can see would be work thrown away.
async function insurancePanel(supabase: any, perms: Record<string, string>, granted: string[]): Panel {
  /* Someone limited to certain properties: counted from their part of each policy, and the
     runs' dates only (lib/insurance-part, lib/payroll-part), never the whole. */
  const { insurancePart } = await import('@/lib/insurance-part');
  const insPart = granted.includes('insurance') && holds(perms, 'insurance.policies') ? await insurancePart(supabase, 'insurance.policies') : null;
  if (insPart) {
    // A past policy, for the record, is neither a draft to finish nor live (lib/past-policy).
    const tracked = insPart.policies.filter((p) => !p.record_only);
    const drafts = tracked.filter((p) => p.is_draft).length;
    return ['insurance', {
      status: { title: `${tracked.length} polic${tracked.length === 1 ? 'y' : 'ies'} at your properties`,
        sub: drafts ? `${drafts} still a draft` : `${tracked.length - drafts} live` },
      badge: 0, action: null,
    }];
  }
  if (!granted.includes('insurance')) return null;
  /* One read of the draft flag, counted here. It used to be three exact counts of policies_seen,
     each working out every policy's hidden money columns (private.hidden_policies) only to count
     rows: 660 ms at the middle and over a second at the slow end, on every page. The table has the
     same row rules as the view (which reads it with the person's own rights), and is_draft is a
     column everyone who may see the policies may read. */
  const { data: rows } = await supabase.from('policies_seen').select('is_draft, record_only');
  // A past policy, for the record, is neither a draft to finish nor live (lib/past-policy).
  const all = ((rows ?? []) as { is_draft: boolean; record_only: boolean }[]).filter((p) => !p.record_only);
  const drafts = all.filter((p) => p.is_draft).length;
  return ['insurance', {
    status: {
      title: drafts === 0 ? 'All policies complete' : `${drafts} draft${drafts === 1 ? '' : 's'} to finish`,
      sub: `${all.length - drafts} live of ${all.length}`,
      href: drafts ? '/policies?show=draft' : undefined,
    },
    badge: drafts,
    action: holds(perms, 'insurance.policies', 'edit')
      ? { href: '/policies?new=1', label: '+ New policy' } : null,
  }];
}

async function payrollPanel(supabase: any, perms: Record<string, string>, granted: string[]): Panel {
  if (granted.includes('payroll')) {
    /* The periods are dates only, readable by anyone who may see Payroll (since Nov 2026). */
    const { runsPart } = await import('@/lib/payroll-part');
    const part = holds(perms, 'payroll.runs') ? await runsPart(supabase) : null;
    const { data: open } = part ? { data: part.filter((r) => r.status !== 'closed') }
      : await supabase.from('payroll_runs')
        .select('id, run_type, status, payroll_periods(starts_on, ends_on, process_on)').neq('status', 'closed');
    /* The run named is the one whose period starts soonest, not whichever the read returned first. */
    const first: any = [...(open ?? [])].sort((a: any, b: any) =>
      String(a.payroll_periods?.starts_on ?? '9999').localeCompare(String(b.payroll_periods?.starts_on ?? '9999')))[0];
    // The portal's date ("Nov 8"), read as the calendar day the period names.
    const md = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
    const label = (r: any) => `${r.run_type === 'regular' ? 'Contractors & payroll' : 'Commission'}${r.payroll_periods
      ? ` ${md(r.payroll_periods.starts_on)} – ${md(r.payroll_periods.ends_on)}` : ''}`;
    /* A run past its process date is late here as on Home and the overview (lib/next-processing), never "open". */
    const { lateRuns } = await import('@/lib/next-processing');
    const late = lateRuns((open ?? []) as any[], todayNY());
    const n = (open ?? []).length;
    return ['payroll', {
      status: late.length
        ? { title: `${late.length} run${late.length === 1 ? '' : 's'} late`,
            sub: `${label(late[0])} · ${late[0].late} day${late[0].late === 1 ? '' : 's'} past its process date${n > late.length ? ` · ${n} open` : ''}`,
            href: `/payroll/runs/${late[0].id}` }
        : first
        ? { title: `${n} run${n === 1 ? '' : 's'} open`, sub: label(first), href: `/payroll/runs/${first.id}` }
        : { title: 'No run open', sub: 'Nothing in progress' },
      badge: late.length,
      // Runs open by themselves, so Payroll has no create here; the status line opens the run (SH-09).
      action: null,
    }];
  }
  return null;
}

async function collectionsPanel(supabase: any, perms: Record<string, string>, granted: string[]): Panel {
  if (granted.includes('collections')) {
    const month = todayNY().slice(0, 8) + '01';
    // The open cases and this month's runs (the 15th's review and the Section 8 run), read together.
    const { loadOpenCases } = await import('@/lib/collections');
    const [open, { data: cyc }] = await Promise.all([
      loadOpenCases(supabase),
      supabase.from('collections_cycles').select('id').eq('month', month),
    ]);
    // NTQ or with the attorney, by the rule Today and Legal cases use (lib/collections withAttorney).
    const { withAttorney: sent } = await import('@/lib/collections');
    const withAttorney = (open ?? []).filter(sent).length;
    const ntq = (open ?? []).length - withAttorney;
    const { count } = cyc?.length ? await supabase.from('collections_reviews').select('id', { count: 'exact', head: true })
      .in('cycle_id', cyc.map((c: any) => c.id)).is('decision', null).is('left_on', null).eq('in_case', false) : { count: 0 };
    /* What needs a person today, counted by the function Collections today lists it with (and Home
       counts it with): the status says it, and the dot is clear only when nothing does (SH-01). */
    let needs = 0, late = 0;
    // Counted as Collections today counts it, for anyone who can see Today's work (owner's rule 2).
    if (holds(perms, 'collections.today.work')) {
      try {
        const { loadSettings } = await import('@/lib/collections-run');
        const { casesToday } = await import('@/lib/collections');
        ({ needs, late } = casesToday((open ?? []) as any[], await loadSettings(supabase), todayNY()));
      } catch { /* settings unreadable: the counts below still stand */ }
    }
    const work = needs + (count ? 1 : 0);
    return ['collections', {
      status: work
        ? { title: `${work} thing${work === 1 ? ' needs' : 's need'} a person today`,
            sub: `${late ? `${late} overdue · ` : ''}${ntq} NTQ${ntq === 1 ? '' : 's'} · ${withAttorney} with the attorney`,
            href: holds(perms, 'collections.today') ? '/collections' : '/collections/review' }
        : { title: `${ntq} open NTQ${ntq === 1 ? '' : 's'} · ${withAttorney} with the attorney`, sub: 'Nothing needs a person today' },
      badge: count ?? 0,
      clear: work === 0,
      action: holds(perms, 'collections.cases', 'edit') ? { href: '?add=1', label: '+ Add a tenant' } : null,
    }];
  }
  return null;
}

async function compliancePanel(supabase: any, perms: Record<string, string>, granted: string[]): Panel {
  if (granted.includes('compliance') && !holds(perms, 'compliance.today.move_outs') && !holds(perms, 'compliance.move_outs')) {
    // Technicians only: there are no move-outs to count for them; the menu says where their page is.
    return ['compliance', { status: { title: 'Technicians', sub: 'Who did what, and how long tenants waited', href: '/compliance/technicians' }, badge: 0, action: null }];
  } else if (granted.includes('compliance')) {
    /* "Needs action" as Move-outs, Today and Home count it, over the same 60 days (CMP-02): one rule,
       lib/compliance-core needsAction, an inspection linked by hand judged by its own state. */
    const { complianceNeeds } = await import('@/lib/compliance-data');
    const { rows, act, none, unassigned, overdue } = await complianceNeeds(supabase);
    return ['compliance', {
      status: act
        ? { title: `${act} move-out${act === 1 ? '' : 's'} need action`, sub: `${none} not in AppWork · ${unassigned} not assigned · ${overdue} overdue`,
          href: '/compliance/move-outs?show=action' }
        : { title: 'Every move-out on track', sub: rows.length ? `${rows.length} in the last 60 days` : 'Nothing read yet' },
      badge: act,
      // The status line above already leads to the list; a second "Needs action" button said the same thing again.
      action: null,
    }];
  }
  return null;
}

/* Leasing: what is waiting on the team, by the one count Leasing today and Home use (lib/leasing-data
   leasingWaiting), so the menu never says a different number (sweep, Dec 15 2026). */
async function leasingPanel(supabase: any, perms: Record<string, string>, granted: string[]): Panel {
  if (!granted.includes('leasing') || !holds(perms, 'leasing.today.queue')) return null;
  const { leasingWaiting } = await import('@/lib/leasing-data');
  const { waiting, late } = await leasingWaiting(supabase);
  return ['leasing', {
    status: waiting
      ? { title: `${waiting} lead${waiting === 1 ? '' : 's'} waiting on the team`, sub: late ? `${late} late` : 'None late yet', href: '/leasing' }
      : { title: 'Nothing waiting on the team', sub: 'Every lead is answered and followed up' },
    badge: waiting,
    clear: waiting === 0,
    action: holds(perms, 'leasing.leads.leads', 'edit') ? { href: '/leasing/leads?add=1', label: '+ Add a lead' } : null,
  }];
}

/* Inventory: what needs someone, by the one rule Inventory today and Home use (lib/inventory-data inventoryNeeds). */
async function inventoryPanel(supabase: any, perms: Record<string, string>, granted: string[]): Panel {
  if (!granted.includes('inventory') || !holds(perms, 'inventory.today.queue')) return null;
  const { inventoryNeeds } = await import('@/lib/inventory-data');
  const n = await inventoryNeeds(supabase, (part) => holds(perms, part));
  return ['inventory', {
    status: n.total
      ? { title: `${n.total} thing${n.total === 1 ? ' needs' : 's need'} someone`, sub: `${n.waiting.length} appliance${n.waiting.length === 1 ? '' : 's'} waiting to be installed`, href: '/inventory' }
      : { title: 'Nothing needs anyone', sub: 'Documents saved, runs posted' },
    badge: n.total,
    clear: n.total === 0,
    action: null,
  }];
}
