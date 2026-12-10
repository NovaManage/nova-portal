import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusalAll } from '@/lib/permissions/server';
import { sha256, AiUnavailable } from '@/lib/ai';
import { readDocument, mimeOf, MAX_BYTES } from '@/lib/inventory-read';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Reads a vendor's document the browser has just put in storage (docs/inventory-plan.md 3.1). The file is
 * never in the request: Vercel refuses a body over 4.5 MB before the code runs. The same file uploaded twice
 * is found by its hash and not read (or paid for) again. The reading is kept on the document's row; the
 * review page turns it into lines and cents, and nothing becomes stock until a person saves it.
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await supabaseServer();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    const refused = await refusalAll(sb, [['inventory.purchases.purchases', 'edit']]);
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });

    const body: any = await req.json().catch(() => ({}));
    const path = typeof body?.path === 'string' ? body.path : '';
    const fileName = String(body?.file_name ?? 'document').slice(0, 200);
    if (!/^documents\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/.test(path)) {
      return NextResponse.json({ error: 'Upload a PDF or a photo (JPEG or PNG).' }, { status: 400 });
    }

    const admin = supabaseAdmin();
    if (!admin) return NextResponse.json({ error: 'File storage is not set up on the server.' }, { status: 500 });
    const { data: file, error: dl } = await admin.storage.from('inventory-files').download(path);
    if (dl || !file) return NextResponse.json({ error: 'The upload didn’t arrive. Try again.' }, { status: 400 });
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return NextResponse.json({ error: 'That file is over 20 MB.' }, { status: 400 });

    const sha = await sha256(bytes);
    const { data: seen } = await sb.from('inventory_documents').select('id, status').eq('sha256', sha).maybeSingle();
    if (seen && seen.status !== 'failed') {
      // Already here: the copy just uploaded isn't needed.
      await admin.storage.from('inventory-files').remove([path]);
      return NextResponse.json({ id: seen.id, duplicate: true, status: seen.status });
    }

    let id = seen?.id as string | undefined;
    if (id) {
      await sb.from('inventory_documents').update({ status: 'reading', problem: null, file_path: path, file_name: fileName }).eq('id', id);
    } else {
      const { data: row, error } = await sb.from('inventory_documents')
        .insert({ file_path: path, file_name: fileName, mime: mimeOf(path), sha256: sha, status: 'reading' }).select('id').single();
      if (error || !row) return NextResponse.json({ error: `The document couldn’t be kept: ${error?.message ?? 'no answer'}.` }, { status: 500 });
      id = row.id;
    }

    try {
      const reading = await readDocument(sb, { bytes, mime: mimeOf(path), fileName, docId: id! });
      await sb.from('inventory_documents').update({ status: 'read', reading }).eq('id', id);
      return NextResponse.json({ id, status: 'read' });
    } catch (e: any) {
      const problem = e instanceof AiUnavailable ? e.message : `It couldn’t be read: ${String(e?.message ?? e).slice(0, 200)}`;
      await sb.from('inventory_documents').update({ status: 'failed', problem }).eq('id', id);
      // Still opened for review: the lines can be typed in by hand.
      return NextResponse.json({ id, status: 'failed', problem });
    }
  } catch (e: any) {
    return NextResponse.json({ error: `The reader failed: ${String(e?.message ?? e).slice(0, 200)}` }, { status: 500 });
  }
}
