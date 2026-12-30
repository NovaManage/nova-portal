import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { refreshNow } from '@/lib/collections-actions';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Reads one case from Rent Manager again (the read a case makes when it is opened with figures over 15
 * minutes old). A request of its own, not a server action: the browser sends server actions one at a
 * time, so this read, which can take most of a minute, held back every press on the case and even the
 * move to the next one (owner's collections lead, Dec 30 2026: sending to legal "even longer than in the
 * past"). refreshNow makes the same checks again; nothing is written to Rent Manager.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'collections.cases', 'edit');
  if (refused) return NextResponse.json({ ok: false, error: refused }, { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ ok: false, error: 'No such case.' }, { status: 400 });
  return NextResponse.json(await refreshNow(id));
}
