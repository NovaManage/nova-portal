import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusalAny } from '@/lib/permissions/server';
import { AiUnavailable } from '@/lib/ai';
import { readSticker, mimeOf } from '@/lib/inventory-read';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Reads an appliance's rating sticker from the photo the phone just stored (plan 3.2): brand, model and
 * serial. The page then looks the serial up with findAppliance, which forgives look-alike characters. When
 * reading is unavailable the answer says so, and the page offers typing the last characters instead.
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await supabaseServer();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    const refused = await refusalAny(sb, [['inventory.field.entries', 'edit'], ['inventory.appliances.appliances', 'edit']]);
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });

    const body: any = await req.json().catch(() => ({}));
    const path = typeof body?.path === 'string' ? body.path : '';
    if (!/^stickers\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(path)) {
      return NextResponse.json({ error: 'Take a photo of the sticker.' }, { status: 400 });
    }
    const admin = supabaseAdmin();
    if (!admin) return NextResponse.json({ error: 'File storage is not set up on the server.' }, { status: 500 });
    const { data: file, error } = await admin.storage.from('inventory-files').download(path);
    if (error || !file) return NextResponse.json({ error: 'The photo didn’t arrive. Try again.' }, { status: 400 });
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength > 8_000_000) return NextResponse.json({ error: 'The photo is too large.' }, { status: 400 });

    try {
      return NextResponse.json(await readSticker(sb, { bytes, mime: mimeOf(path) }));
    } catch (e: any) {
      return NextResponse.json({ readable: false, brand: null, model: null, serial: null,
        unavailable: e instanceof AiUnavailable ? 'reading_off' : 'failed' });
    }
  } catch (e: any) {
    return NextResponse.json({ error: `The reader failed: ${String(e?.message ?? e).slice(0, 200)}` }, { status: 500 });
  }
}
