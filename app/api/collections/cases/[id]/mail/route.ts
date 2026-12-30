import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { previewCaseEmail } from '@/lib/collections-actions';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * A case email as it will go (who, subject, attachments; for the attorney, the tenant's files with the
 * signed lease picked), read before it is sent. A request of its own, not a server action: the attorney's
 * search through the tenant's files can take a minute, and the browser sends server actions one at a time,
 * so reading it ahead held back every press on the case (owner's collections lead, Dec 30 2026).
 * previewCaseEmail makes the same checks again; nothing is sent or written.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['collections.cases', 'edit'], ['collections.cases.balances', 'view']]);
  if (refused) return NextResponse.json({ ok: false, error: refused }, { status: 403 });
  const { id } = await params;
  const key = req.nextUrl.searchParams.get('key');
  if (!/^[0-9a-f-]{36}$/.test(id) || !['attorney', 'marshal', 'pm_reinstatement'].includes(key ?? '')) return NextResponse.json({ ok: false, error: 'No such email.' }, { status: 400 });
  return NextResponse.json(await previewCaseEmail(id, key as 'attorney' | 'marshal' | 'pm_reinstatement'));
}
