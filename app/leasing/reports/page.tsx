import { notFound } from 'next/navigation';
import { readAll } from '@/lib/supabase/read-all';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { loadLeads, loadLeasingSettings } from '@/lib/leasing-data';
import { breakdown, FUNNEL, insights, monthOf, reached, summarize, type RCall, type RShowing, type RUnit } from '@/lib/leasing-reports-core';
import { SOURCE_LABEL } from '@/lib/leasing-core';
import { SHEET_DETAIL } from '@/lib/leasing-sheet-core';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { matchesPick, pickFromAddress, pickIsEmpty } from '@/lib/property-foundation';
import ReportsView from './ReportsView';

export const dynamic = 'force-dynamic';

const RANGES = { '90': 90, '365': 365, all: 3650 } as const;
type Range = keyof typeof RANGES;

/** Every row of a table since a time: the shared whole-table read (lib/supabase/read-all.ts), its later pages side by side. */
async function all(sb: any, table: string, cols: string, since: string, col: string, extra?: (q: any) => any): Promise<any[]> {
  const { data, error } = await readAll(() => { const q = sb.from(table).select(cols).gte(col, since).order(col).order('id'); return extra ? extra(q) : q; });
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Leasing reports: how leads turn into move-ins over a period, by month, source, property and agent;
 * how fast they are answered; why they are lost; and what stands out (lib/leasing-reports-core.ts).
 * Everything is read through the person's own session, so their property limit holds.
 *
 * The property filter every module shares (location, portfolio, group, property; owner, Dec 16 2026) is kept in
 * the address (?location=&portfolio=&group=&property=, several names joined by "|"), because the numbers are
 * worked out here: the leads at the places picked (a part counts under its property), their stage moves,
 * showings and calls, and the units there. A call to the leasing line that belongs to no lead has no property,
 * so it stays whole, and the page says so.
 */
export default async function LeasingReports({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.reports', 'view')) notFound();
  const sp = await searchParams;
  const range: Range = typeof sp.range === 'string' && sp.range in RANGES ? (sp.range as Range) : '365';
  const now = new Date();
  const since = new Date(+now - RANGES[range] * 86_400_000).toISOString();
  const [settings, periodLeads, allMoves, allShowings, allCalls, { data: allUnits }, foundation] = await Promise.all([
    loadLeasingSettings(sb), loadLeads(sb, since),
    all(sb, 'leasing_events', 'lead_id, detail', since, 'at', (q) => q.eq('kind', 'stage')),
    all(sb, 'leasing_showings', 'lead_id, status, starts_at, agent_id', since, 'starts_at'),
    all(sb, 'leasing_calls', 'at, direction, status, talk_sec, leasing_queue, lead_id', since, 'at'),
    readAll(() => sb.from('leasing_units').select('property_id, status, kind, property:properties(name), facts:leasing_unit_facts(offer)').is('gone_at', null).order('id')),
    loadPropertyFoundation(sb),
  ]);
  const pick = pickFromAddress(foundation, sp);
  const scoped = !pickIsEmpty(pick);
  // The filter offers the places of every lead in the period, with how many.
  const placeRows = periodLeads.map((l: any) => l.property_id as string | null);
  const rawLeads = scoped ? periodLeads.filter((l: any) => matchesPick(foundation, l.property_id, pick)) : periodLeads;
  const kept = new Set(rawLeads.map((l: any) => l.id as string));
  const onLead = (r: { lead_id: string | null }) => !scoped || (r.lead_id != null && kept.has(r.lead_id));
  const moves = allMoves.filter(onLead);
  const showings = allShowings.filter(onLead);
  // A call on a lead follows its lead; one that belongs to no lead can't be put at a property and stays.
  const calls = scoped ? allCalls.filter((c) => c.lead_id == null || kept.has(c.lead_id)) : allCalls;
  const units = scoped ? ((allUnits ?? []) as any[]).filter((u) => matchesPick(foundation, u.property_id, pick)) : allUnits;
  // A lead from the old sheet has a contact day but no time: counted as answered, never timed.
  const leads = rawLeads.map((l) => ({ ...l, timed: l.source_detail !== SHEET_DETAIL }));
  const target = settings.first_contact_minutes;
  const far = reached(leads as any, moves.map((m) => ({ lead_id: m.lead_id, to: m.detail?.to })).filter((m) => m.to), showings as RShowing[]);
  const runits: RUnit[] = ((units ?? []) as any[]).filter((u) => (u.kind ?? 'residential') === 'residential').map((u) => {
    const f = Array.isArray(u.facts) ? u.facts[0] : u.facts;
    return { property_id: u.property_id, property_name: u.property?.name ?? 'A property', available: u.status === 'vacant' || u.status === 'notice', offered: !f || f.offer !== false };
  });
  const total = summarize('all', 'All leads', leads as any, far, target);
  const funnel = FUNNEL.map((s) => ({ stage: s, n: (leads as any[]).filter((l) => FUNNEL.indexOf(far.get(l.id) ?? 'new') >= FUNNEL.indexOf(s)).length }));
  const lost = new Map<string, number>();
  for (const l of leads) if (l.stage === 'lost' && l.lost_reason) lost.set(l.lost_reason, (lost.get(l.lost_reason) ?? 0) + 1);
  const done = (showings as RShowing[]).filter((s) => s.status === 'showed' || s.status === 'no_show');
  const lineCalls = (calls as RCall[]).filter((c) => c.leasing_queue && c.direction === 'incoming');

  return (
    <ReportsView range={range} target={target} foundation={foundation} pick={pick} placeRows={placeRows}
      total={total} funnel={funnel}
      byMonth={breakdown(leads as any, far, target, (l) => [monthOf(l.received_at), monthOf(l.received_at)]).sort((a, b) => (a.key < b.key ? 1 : -1))}
      bySource={breakdown(leads as any, far, target, (l) => [l.source, SOURCE_LABEL[l.source]])}
      byProperty={breakdown(leads as any, far, target, (l: any) => [l.property_id ?? 'none', l.property_name ?? l.listing_name ?? 'No property yet'])}
      byAgent={breakdown(leads as any, far, target, (l) => [l.agent_id ?? 'none', l.agent_name ?? 'No agent'])}
      lost={[...lost.entries()].sort((a, b) => b[1] - a[1]).map(([reason, n]) => ({ reason, n }))}
      showings={{ booked: showings.length, showed: done.filter((s) => s.status === 'showed').length, noShow: done.filter((s) => s.status === 'no_show').length }}
      calls={{ all: calls.length, onLeads: (calls as RCall[]).filter((c) => c.lead_id).length, line: lineCalls.length,
        lineMissed: lineCalls.filter((c) => !(c.status === 'answered' && c.talk_sec >= 10)).length }}
      insights={insights({ leads: leads as any, far, targetMin: target, showings: showings as RShowing[], calls: calls as RCall[], units: runits, now })} />
  );
}
