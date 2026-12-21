import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAny } from '@/lib/permissions/server';
import { todayNY } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/**
 * A one-time upload address for a photo from the field (a proof photo or an appliance's sticker), signed after
 * the person's own check. The path is the server's, never the browser's.
 *
 * It is a route, not a server action, on purpose: Next sends a page's server actions one at a time, so a
 * ticket asked for ahead of the next photo would otherwise sit in front of the Save that follows it (owner,
 * Dec 21 2026: "the picture upload ... I need it instant").
 */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  if (!(await signedIn(sb))) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const refused = await refusalAny(sb, [['inventory.field.entries', 'edit'], ['inventory.appliances.appliances', 'edit'], ['inventory.stock.stock', 'edit']]);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });

  const body: any = await req.json().catch(() => ({}));
  const kind = body?.kind === 'sticker' ? 'sticker' : body?.kind === 'photo' ? 'photo' : null;
  if (!kind) return NextResponse.json({ error: 'Take a photo.' }, { status: 400 });
  const admin = supabaseAdmin();
  if (!admin) return NextResponse.json({ error: 'File storage is not set up on the server.' }, { status: 500 });
  const path = `${kind}s/${todayNY().slice(0, 7)}/${randomUUID()}.jpg`;
  const { data, error } = await admin.storage.from('inventory-files').createSignedUploadUrl(path);
  if (error || !data) return NextResponse.json({ error: `The upload couldn’t start: ${error?.message ?? 'no answer'}.` }, { status: 502 });
  return NextResponse.json({ path, token: data.token }, { headers: { 'cache-control': 'no-store' } });
}
