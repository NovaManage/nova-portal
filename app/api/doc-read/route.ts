import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { aiReadRefusal } from '@/lib/api-guard';
import { refusal } from '@/lib/permissions/server';
import { budget, sha256, AiUnavailable } from '@/lib/ai';
import {
  readFinanceAgreement, checkFinanceAgainstPortal, FINANCE_READING_VERSION,
} from '@/lib/ai-finance';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Reads a document already attached to a policy.
 *
 * It works from the storage path rather than an upload, so the same call reads
 * a file the moment it arrives and reads one that has been sitting on the
 * policy for a year. A reading is kept against the file's own hash, so opening
 * the same agreement twice costs nothing the second time.
 *
 * What comes back is a reading and a comparison: the comparison is arithmetic
 * done here, never asked of the model.
 */
export async function POST(req: NextRequest) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const refused = await aiReadRefusal(sb, 'insurance.policies');
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  // A finance agreement is all money (its terms, payments and the reading of them): Policies › Money
  // and accruals, as on the policy's Financing tab (security review H2).
  const noMoney = await refusal(sb, 'insurance.policies.money', 'view');
  if (noMoney) return NextResponse.json({ error: noMoney }, { status: 403 });

  const body = await req.json().catch(() => null);
  const storagePath = body?.storagePath as string | undefined;
  const policyId = body?.policyId as string | undefined;
  const fileName = (body?.fileName as string) ?? 'document.pdf';
  const kind = (body?.kind as string) ?? 'finance_agreement';
  if (!storagePath || !policyId) {
    return NextResponse.json({ error: 'Which document?' }, { status: 400 });
  }
  if (kind !== 'finance_agreement') {
    return NextResponse.json({ error: 'Only finance agreements are read here.' },
      { status: 400 });
  }

  const { data: file, error: dlErr } = await sb.storage
    .from('policy-documents').download(storagePath);
  if (dlErr || !file) {
    return NextResponse.json({ error: 'Could not open that file from storage.' },
      { status: 404 });
  }
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > 20_000_000) {
    return NextResponse.json({ error: 'That file is over 20 MB.' }, { status: 400 });
  }
  const sha = await sha256(bytes);

  /* What the portal already holds, so the reading can be held against it. */
  const { data: terms } = await sb.from('policy_finance_terms')
    .select('*').eq('policy_id', policyId).eq('active', true)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const { data: cash } = await sb.from('cash_events')
    .select('amount, kind').eq('policy_id', policyId);
  const scheduled = (cash ?? []).length
    ? { count: (cash ?? []).filter((c: any) => c.kind !== 'fee').length,
        total: (cash ?? []).reduce((t: number, c: any) => t + Number(c.amount), 0) }
    : null;

  const { data: seen } = await sb.from('document_readings')
    .select('id, findings, model, cost_usd')
    .eq('sha256', sha).eq('prompt_version', FINANCE_READING_VERSION)
    .eq('kind', 'finance_agreement').maybeSingle();

  if (seen) {
    return NextResponse.json({
      reading: seen.findings, readingId: seen.id, model: seen.model,
      cached: true, cost: 0,
      checks: checkFinanceAgainstPortal(seen.findings as any, terms, scheduled),
    });
  }

  const b = await budget();
  if (!b.ok) return NextResponse.json({ error: b.reason }, { status: 503 });

  try {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));
    const { text, totalPages } = await extractText(pdf, { mergePages: true });
    const flat = String(text).replace(/\u0000/g, ' ');
    const chars = flat.replace(/\s/g, '').length;

    const context = terms ? [
      `Finance company id: ${terms.finance_company_id ?? 'not set'}`,
      `Agreement number: ${terms.agreement_number ?? 'not set'}`,
      `Down payment: ${terms.down_payment ?? 'not set'}`,
      `Instalments: ${terms.installment_count ?? 'not set'}`
        + ` of ${terms.installment_amount ?? 'not set'}`,
      `First instalment: ${terms.first_installment_date ?? 'not set'}`,
    ].join('\n') : undefined;

    const res = await readFinanceAgreement({
      // A scan has no text to send, so the pages themselves go instead.
      text: chars >= 200 ? flat : undefined,
      pdfBase64: chars < 200
        ? Buffer.from(new Uint8Array(bytes)).toString('base64') : undefined,
      fileName, context, ref: { table: 'policies', id: policyId },
    });

    const { data: row } = await sb.from('document_readings').insert({
      sha256: sha, prompt_version: FINANCE_READING_VERSION, kind: 'finance_agreement',
      file_name: fileName, storage_path: storagePath, model: res.model,
      pages: totalPages, findings: res.data, cost_usd: Number(res.cost.toFixed(4)),
      source_table: 'policies', source_id: policyId,
    }).select('id').maybeSingle();

    return NextResponse.json({
      reading: res.data, readingId: row?.id ?? null, model: res.model,
      cached: false, cost: Number(res.cost.toFixed(4)),
      scanned: chars < 200,
      checks: checkFinanceAgainstPortal(res.data, terms, scheduled),
    });
  } catch (e: any) {
    return NextResponse.json({
      error: e instanceof AiUnavailable
        ? e.message
        : `Could not read that agreement: ${String(e?.message ?? e).slice(0, 200)}`,
    }, { status: 422 });
  }
}
