'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { todayNY } from '@/lib/dates';
import { myPermissions, holds } from '@/lib/permissions/server';
import { brokerOnly, reviewerOnly } from '@/lib/access';
import { cleanQuery, likePattern, rank, MIN_QUERY, PER_GROUP, type Hit } from '@/lib/search';

/** "Mar 1, 2027", or nothing. A date column is a calendar day, so it is read at noon. */
const day = (d: string | null | undefined) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
/** "active" → "Active": statuses are stored as words, shown as labels. */
const cap = (s: string | null | undefined) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');
const join = (...xs: Array<string | null | undefined | false>) => xs.filter(Boolean).join(' · ');

/** Rows matching the pattern in any of these columns, each column asked separately, at most n apiece. */
async function anyOf(base: () => any, cols: string[], pat: string, n: number): Promise<any[]> {
  // One query per column with .ilike(), never a hand-built .or() string: the person's text
  // stays a value and can't add a filter of its own.
  const res = await Promise.all(cols.map((c) => base().ilike(c, pat).limit(n)));
  const seen = new Map<string, any>();
  for (const r of res) for (const row of (r.data ?? [])) {
    const k = String(row.id ?? `${row.location_id}-${row.lease_id}`);
    if (!seen.has(k)) seen.set(k, row);
  }
  return [...seen.values()];
}

/**
 * Records matching the text, across what this person can open. Everything is read with
 * their own session: row level security and their property limit decide what comes back.
 * The permission checks here only skip groups they can't open, so nothing is asked for
 * that would come back empty anyway. A group that fails is left out, not reported: a
 * search box is the wrong place for a database error.
 */
export async function findRecords(raw: string): Promise<{ q: string; hits: Hit[] }> {
  const q = cleanQuery(raw);
  if (q.length < MIN_QUERY) return { q, hits: [] };
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { q, hits: [] };
  const perms = await myPermissions(sb);
  // The time-card reviewer sees her review and nothing else, so she has nothing to search.
  if (reviewerOnly(perms) || brokerOnly(perms)) return { q, hits: [] };
  const pat = likePattern(q);
  const n = PER_GROUP * 2;

  const groups: Array<Promise<Hit[]>> = [];

  if (holds(perms, 'insurance.policies')) groups.push((async () => {
    const cols = 'id, policy_number, status, is_draft, record_only, effective_date, expiration_date, carriers(name), policy_types(name)';
    // By number, by carrier, and by a property the policy covers (its allocations): people
    // think of a policy as "the Maple Court flood policy" as often as by its number.
    const [byNumber, carriers, props] = await Promise.all([
      anyOf(() => sb.from('policies_seen').select(cols), ['policy_number'], pat, n),
      sb.from('carriers').select('id').ilike('name', pat).limit(n),
      sb.from('properties').select('id, name').ilike('name', pat).eq('active', true).limit(n),
    ]);
    const carrierIds = (carriers.data ?? []).map((c: any) => c.id);
    const propIds = (props.data ?? []).map((x: any) => x.id);
    const [byCarrier, allocs] = await Promise.all([
      carrierIds.length
        ? sb.from('policies_seen').select(cols).in('carrier_id', carrierIds).order('expiration_date', { ascending: false }).limit(n)
        : Promise.resolve({ data: [] }),
      propIds.length
        ? sb.from('policy_allocations_seen').select('policy_id, property_id').in('property_id', propIds).is('ended_date', null).limit(n * 4)
        : Promise.resolve({ data: [] }),
    ]);
    const allocIds = [...new Set(((allocs as any).data ?? []).map((a: any) => a.policy_id))];
    // Which of the matching properties each policy covers, to say why it was found.
    const propName = new Map((props.data ?? []).map((x: any) => [x.id, x.name]));
    const covers = new Map<string, string[]>();
    for (const a of ((allocs as any).data ?? [])) {
      const list = covers.get(a.policy_id) ?? [];
      const nm = propName.get(a.property_id);
      if (nm && !list.includes(nm)) list.push(nm);
      covers.set(a.policy_id, list);
    }
    const byProperty = allocIds.length
      ? ((await sb.from('policies_seen').select(cols).in('id', allocIds)
        // Running by its dates, not the stored status: an import left drafts running to
        // 2027 marked expired (Nov 2026), and the policy list never trusted that word either.
        .not('status', 'in', '(cancelled,rewritten)').gte('expiration_date', todayNY())
        .order('expiration_date').limit(n)).data ?? [])
      : [];
    const rows: any[] = [];
    for (const p of [...byNumber, ...((byCarrier as any).data ?? []), ...byProperty]) if (!rows.some((r) => r.id === p.id)) rows.push(p);
    return rank(rows.map((p: any) => ({
      group: 'Policies',
      title: p.policy_number || 'Policy with no number',
      sub: join(covers.get(p.id)?.length ? `covers ${covers.get(p.id)!.join(', ')}` : null,
        p.carriers?.name, p.policy_types?.name, p.record_only ? 'Past policy' : p.is_draft ? 'Draft'
          : ['cancelled', 'rewritten'].includes(p.status) ? cap(p.status)
          : p.expiration_date && p.expiration_date < todayNY() ? 'Expired' : 'Active',
        p.expiration_date && `ends ${day(p.expiration_date)}`),
      href: `/policies/${p.id}`,
    })), q);
  })());

  if (holds(perms, 'insurance.claims')) groups.push((async () => {
    const rows = await anyOf(() => sb.from('claims_seen').select('id, claim_number, status, date_of_loss, properties(name), carriers(name)'),
      ['claim_number', 'description'], pat, n);
    return rank(rows.map((c: any) => ({
      group: 'Claims',
      title: c.claim_number ? `Claim ${c.claim_number}` : `Claim, loss on ${day(c.date_of_loss) || 'an unknown day'}`,
      sub: join(c.properties?.name, c.carriers?.name, cap(c.status), c.date_of_loss && `loss ${day(c.date_of_loss)}`),
      href: `/claims/${c.id}`,
    })), q);
  })());

  if (holds(perms, 'collections.cases')) groups.push((async () => {
    const rows = await anyOf(() => sb.from('collections_cases_seen')
      .select('id, name, unit, property_name, status, sent_attorney_on, closed_on, approved_on, is_test')
      .order('approved_on', { ascending: false }),
    ['name', 'unit', 'property_name', 'docket_no'], pat, n);
    return rank(rows.map((c: any) => ({
      group: 'NTQ and legal cases',
      title: c.name || 'Unnamed tenant',
      sub: join(c.property_name, c.unit && `unit ${c.unit}`,
        c.status === 'open' ? (c.sent_attorney_on ? 'with the attorney' : 'NTQ open') : (c.closed_on ? `closed ${day(c.closed_on)}` : cap(c.status)),
        c.is_test && 'Test'),
      href: c.sent_attorney_on ? `/collections/court/${c.id}` : `/collections/cases/${c.id}`,
    })), q);
  })());

  if (holds(perms, 'compliance.move_outs')) groups.push((async () => {
    const rows = await anyOf(() => sb.from('compliance_move_outs')
      .select('location_id, lease_id, tenant, property, unit, move_out')
      .order('move_out', { ascending: false }),
    ['tenant', 'unit', 'property'], pat, n);
    return rank(rows.map((m: any) => ({
      group: 'Move-outs',
      title: m.tenant || 'Unnamed tenant',
      sub: join(m.property, m.unit && `unit ${m.unit}`, m.move_out && `moved out ${day(m.move_out)}`),
      href: `/compliance/move-outs?open=${m.location_id}-${m.lease_id}`,
    })), q);
  })());

  if (holds(perms, 'admin.people')) groups.push((async () => {
    const rows = await anyOf(() => sb.from('v_users').select('id, full_name, email, active'), ['full_name', 'email'], pat, n);
    // The permissions page opens only to those who manage them (can_manage_permissions).
    const perm = holds(perms, 'admin.permissions', 'edit');
    return rank(rows.map((u: any) => ({
      group: 'People',
      title: u.full_name || u.email,
      sub: join(u.full_name ? u.email : null, !u.active && 'Turned off'),
      // Someone who can manage permissions lands on that person; anyone else on the list.
      href: perm ? `/users/permissions?p=${u.id}` : '/users',
    })), q);
  })());

  const settled = await Promise.allSettled(groups);
  const hits = settled.flatMap((s) => (s.status === 'fulfilled' ? s.value.slice(0, PER_GROUP) : []));
  return { q, hits };
}
