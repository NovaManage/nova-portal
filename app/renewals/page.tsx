import { todayNY } from '@/lib/dates';
import { supabaseServer } from '@/lib/supabase/server';
import { milestones, DEFAULTS, type Settings } from '@/lib/renewal';
import RenewalsView from './RenewalsView';
import { insurancePart, renewalStages } from '@/lib/insurance-part';
import { RenewalsPart } from '../policies/PolicyParts';
import { Page, PageHead } from '@/components/ui';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { readAll } from '@/lib/supabase/read-all';

export const dynamic = 'force-dynamic';

export default async function Renewals() {
  const sb = await supabaseServer();
  /* Someone limited to certain properties: their policies' renewals, read only (lib/insurance-part). */
  const part = await insurancePart(sb, 'insurance.renewals');
  if (part) return <RenewalsPart part={part} stages={await renewalStages(sb, part)} />;

  const [{ data: cfg }, { data: policies }, { data: cycles },
         { data: excl }, { data: subs }, { data: stds }, { data: ptypes }, refs, foundation, { data: allocs }] = await Promise.all([
    sb.from('renewal_settings').select('*').single(),
    sb.from('policies_seen')
      .select(`id, policy_number, effective_date, expiration_date, total_premium, status,
               policy_types(code, name), carriers(name), brokerages(name),
               broker_contacts(name, email),
               policy_allocations:policy_allocations_seen(ended_date, properties(name))`)
      .eq('is_draft', false)
      .not('status', 'in', '("cancelled","rewritten")')
      .order('expiration_date'),
    sb.from('renewal_cycles_seen')
      .select(`*, policies:policies_seen!renewal_cycles_policy_id_fkey(id, policy_number, policy_type_id,
                 total_premium, policy_types(code, name), carriers(name), brokerages(name),
                 policy_allocations:policy_allocations_seen(ended_date, properties(name), entities(name))),
               renewal_quotes(id, is_incumbent, brokerage_id, status, premium, coverage, additional_insured,
                 bind_checked_at, policy_checked_at, quote_review_answers(point_key, point_text, outcome, answered_at),
                 brokerages(name), carriers(name),
                 quote_exclusions(exclusion_id), quote_sublimits(sublimit_id, amount),
                 quote_standards(standard_id, status),
                 quote_documents(kind), renewal_comparisons(written_at)),
               renewal_events(kind, quote_id, occurred_at, body),
               renewal_tasks(id, sort, done_at, note, auto_key)`)
      .order('expiration_date'),
    sb.from('exclusions').select('*').eq('active', true).order('stance').order('name'),
    sb.from('sublimits').select('*').eq('active', true).order('name'),
    sb.from('coverage_standards').select('*').eq('active', true).order('sort').order('name'),
    sb.from('policy_types').select('id, code, name, category').eq('active', true)
      .order('sort_order').order('code'),
    Promise.all([
      sb.from('brokerages').select('id, name').eq('active', true).order('name'),
      sb.from('broker_contacts').select('id, name, brokerage_id').eq('active', true).order('name'),
      sb.from('carriers').select('id, name').eq('active', true).order('name'),
    ]),
    /* The property filter every module shares (owner, Dec 16 2026). Insurance keeps the whole tree (a level is
       a property it insures), as on Policies. Each policy's properties are read whole, for any list here. */
    loadPropertyFoundation(sb, { tree: true }),
    readAll(() => sb.from('policy_allocations_seen').select('id, policy_id, property_id, ended_date').order('id')),
  ]);
  /* The properties each policy is at: those still on it, else (a policy that lapsed with every line ended) the
     ones it had, so an expired policy is still found under its property. */
  const placesOf: Record<string, string[]> = {};
  const live: Record<string, string[]> = {};
  for (const a of (allocs ?? []) as any[]) {
    if (!a.property_id) continue;
    (placesOf[a.policy_id] ??= []).push(a.property_id);
    if (!a.ended_date) (live[a.policy_id] ??= []).push(a.property_id);
  }
  for (const id of Object.keys(placesOf)) placesOf[id] = [...new Set(live[id]?.length ? live[id] : placesOf[id])];

  // The last few runs of the reminder job, so a job that is not running is
  // visible on the page that depends on it.
  const { data: runs } = await sb.from('renewal_runs')
    .select('*').order('ran_at', { ascending: false }).limit(5);

  const { data: policyDocs } = await sb.from('policy_documents')
    .select('policy_id, kind').eq('active', true);
  /* Every email to a broker in the last four months, newest first, for the office to follow up
     (owner, Nov 25 2026), and who sent each. */
  const since = new Date(Date.now() - 120 * 86400000).toISOString();
  const { data: emails } = await sb.from('broker_emails').select('*').gte('created_at', since)
    .order('created_at', { ascending: false }).limit(400);
  const senders = [...new Set((emails ?? []).map((e: any) => e.sent_by).filter(Boolean))];
  const { data: names } = senders.length
    ? await sb.from('profiles').select('id, full_name').in('id', senders) : { data: [] as any[] };
  // The policy each renewal produced, so a finished one can say where it went.
  const { data: successorLinks } = await sb.from('policy_links')
    .select('predecessor_id, successor_id, policies:policies_seen!policy_links_successor_id_fkey(policy_number, is_draft, total_premium)')
    .neq('kind', 'property_move');
  // Only the issued policy (Policy / dec pages) counts, not a binder (owner, Nov 26 2026).
  const withDocs = new Set((policyDocs ?? []).filter((d: any) => d.kind === 'policy').map((d: any) => d.policy_id));
  const lossRunsOn = new Set((policyDocs ?? []).filter((d: any) => d.kind === 'loss_runs').map((d: any) => d.policy_id));

  const { data: gaps } = await sb.from('v_coverage_gaps')
    .select('*').order('days_lapsed', { ascending: false });

  // Renewals a carrier is holding until inspection work is done.
  const { data: renewalBlocks } = await sb.from('v_renewal_blocks').select('*');

  const s: Settings = { ...DEFAULTS, ...(cfg ?? {}) };
  const today = todayNY();

  // Where each policy sits against its own timetable.
  // A property moved off a policy mid-term links it to another policy without renewing it.
  const { data: links } = await sb.from('policy_links').select('predecessor_id').neq('kind', 'property_move');
  const renewed = new Set((links ?? []).map((l: any) => l.predecessor_id));

  const upcoming = (policies ?? [])
    // Already renewed means the work is done; it belongs in history, not here.
    .filter((p: any) => !renewed.has(p.id))
    .map((p: any) => {
    const m = milestones(p.expiration_date, s);
    const cycle = (cycles ?? []).find((c: any) =>
      c.policy_id === p.id && c.expiration_date === p.expiration_date);
    const days = Math.round(
      (new Date(`${p.expiration_date}T00:00:00Z`).getTime()
        - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
    return {
      ...p,
      properties: [...new Set((p.policy_allocations ?? []).filter((a: any) => !a.ended_date)
        .map((a: any) => a.properties?.name).filter(Boolean))],
      milestones: m,
      days,
      cycle_id: cycle?.id ?? null,
      stage: cycle?.stage ?? null,
      shoppingOpen: days <= s.days_before_start && days >= 0,
    };
  });

  const [brokerages, contacts, carriers] = refs as any[];

  return (
    <Page template="list">
      <PageHead title="Renewals"
        lede={`Each renewal is worked step by step on its own page, and opens by itself ${s.days_before_start} days before the policy expires.`} />
      <RenewalsView
        settings={s}
        rawSettings={cfg}
        foundation={foundation}
        placesOf={placesOf}
        runs={runs ?? []}
        upcoming={upcoming}
        gaps={gaps ?? []}
        blocks={renewalBlocks ?? []}
        cycles={(cycles ?? []).map((c: any) => {
          const link: any = (successorLinks ?? []).find((l: any) => l.predecessor_id === c.policy_id);
          return {
            ...c, policyHasDoc: withDocs.has(c.policy_id), lossRunDocs: lossRunsOn.has(c.policy_id) ? 1 : 0,
            successor: link ? { id: link.successor_id, policy_number: link.policies?.policy_number,
              is_draft: link.policies?.is_draft, hasDoc: withDocs.has(link.successor_id),
              total_premium: link.policies?.total_premium == null ? null : Number(link.policies.total_premium) } : null,
          };
        })}
        exclusions={excl ?? []}
        sublimits={subs ?? []}
        standards={stds ?? []}
        policyTypes={ptypes ?? []}
        brokerages={brokerages.data ?? []}
        contacts={contacts.data ?? []}
        carriers={carriers.data ?? []}
        emails={emails ?? []}
        people={Object.fromEntries((names ?? []).map((n: any) => [n.id, n.full_name]))}
      />
    </Page>
  );
}
