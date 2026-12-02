import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { aiReadRefusal } from '@/lib/api-guard';
import {
  listsFor, policyTypeOfCycle, downloadStored, readPdf, readText,
} from '@/lib/quote-read-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Reads a quote and returns candidate values to confirm.
 *
 * Two readings happen, and both are kept. The pattern matcher runs on every
 * file, costs nothing and never invents a figure. Then the document is read
 * properly — which is what answers the questions no pattern can: whether the
 * water backup limit is inside the premium or beside it, what the deductible
 * does on wind, what the document is silent about.
 *
 * A file arrives as a path in storage, never in the request itself (see
 * quote-read-run.ts for why). Pasted text still comes in the form, being small.
 * A reading is stored against the file's own hash, so the same proposal
 * attached twice, or re-opened a week later, is free the second time.
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await supabaseServer();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    const refused = await aiReadRefusal(sb, 'insurance.renewals');
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });

    const isJson = (req.headers.get('content-type') ?? '').includes('application/json');
    const body: any = isJson ? await req.json().catch(() => ({})) : null;
    const form = isJson ? null : await req.formData();
    const field = (k: string) => {
      const v = isJson ? body?.[k] : form!.get(k);
      return typeof v === 'string' && v ? v : null;
    };

    const quoteId = field('quote_id');
    const context = field('context') ?? undefined;
    const lists = await listsFor(sb, await policyTypeOfCycle(sb, field('cycle_id')));

    const pasted = field('text');
    if (pasted && pasted.trim().length > 40) {
      return NextResponse.json(await readText(sb, { text: pasted, lists, context, quoteId }));
    }

    const storagePath = field('storage_path');
    if (!storagePath) return NextResponse.json({ error: 'No file' }, { status: 400 });

    let bytes: ArrayBuffer;
    try {
      bytes = await downloadStored(sb, storagePath);
    } catch (e: any) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }

    try {
      const read = await readPdf(sb, {
        bytes, fileName: field('file_name') ?? 'document.pdf', lists, context, quoteId,
        storagePath,
      });
      return NextResponse.json(read);
    } catch (e: any) {
      return NextResponse.json(
        { error: `Could not read that PDF: ${e.message}. If it is a scan, the text has to be `
          + 'recognised first — try exporting a text PDF from the original.' },
        { status: 422 });
    }
  } catch (e: any) {
    // Whatever went wrong, the page gets an answer it can read.
    return NextResponse.json({ error: `The reader failed: ${String(e?.message ?? e).slice(0, 200)}` },
      { status: 500 });
  }
}
