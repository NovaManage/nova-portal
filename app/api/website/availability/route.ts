import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readAll } from '@/lib/supabase/read-all';
import { todayNY } from '@/lib/dates';
import { hiddenProperties } from '@/lib/leasing-data';
import { excludedFrom } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { websiteAvailability, type WebsiteAvailability } from '@/lib/leasing-website-core';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * The company website's one read from the portal (owner, Dec 28 2026: "Yes" to a small read-only link,
 * no names). Public on purpose, so it takes nothing from the caller and answers only what
 * lib/leasing-website-core.ts lets out: unit numbers held back, and units with a pending move-in.
 * Kept five minutes, on the server and at the edge, so a busy page or a stranger costs one read.
 */
const KEEP_MS = 5 * 60_000;
let kept: { at: number; body: WebsiteAvailability } | null = null;

const headers = { 'Access-Control-Allow-Origin': '*' };
const refuse = () => NextResponse.json({ error: 'Not available right now' }, { status: 503, headers: { ...headers, 'Cache-Control': 'no-store' } });

async function read(): Promise<WebsiteAvailability | null> {
  const db = supabaseAdmin();
  if (!db) return null;
  const foundation = await loadPropertyFoundation(db);
  const [hidden, units, last] = await Promise.all([
    hiddenProperties(db, undefined, foundation),
    readAll(() => db.from('leasing_units')
      .select('rm_location_id, rm_property_id, rm_unit_id, property_id, name, status, status_since, bedrooms, bathrooms, kind, facts:leasing_unit_facts(offer)')
      .is('gone_at', null).in('status', ['vacant', 'reserved']).order('name').order('id')),
    db.from('leasing_unit_reads').select('finished_at').eq('status', 'done').order('started_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (units.error || last.error) return null;
  const rows = ((units.data ?? []) as any[])
    .filter((u) => !hidden.has(u.property_id) && !excludedFrom(foundation, 'leasing', u.property_id, u.rm_unit_id))
    .map((u) => { const f = Array.isArray(u.facts) ? u.facts[0] : u.facts; return { ...u, offer: !f || f.offer !== false }; });
  return websiteAvailability(rows, todayNY(), last.data?.finished_at ?? null);
}

export async function GET() {
  if (!kept || Date.now() - kept.at > KEEP_MS) {
    try {
      const body = await read();
      if (!body) return refuse();
      kept = { at: Date.now(), body };
    } catch { return refuse(); }
  }
  return NextResponse.json(kept.body, { headers: { ...headers, 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
}
