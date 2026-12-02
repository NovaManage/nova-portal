import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { runImport, enrichImported } from '@/lib/collections-import';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Brings the Eviction Status sheet's rows in (public.trigger_collections_import).
 * Same guard as the other jobs: the caller presents CRON_SECRET. Safe to run
 * again: only rows still waiting are read.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const url = new URL(req.url);
  if (url.searchParams.get('step') === 'enrich') return NextResponse.json(await enrichImported(db, { budgetMs: 270000 }));
  const imported = await runImport(db, { budgetMs: 150000 });
  const enriched = await enrichImported(db, { budgetMs: 110000 });
  return NextResponse.json({ imported, enriched });
}
