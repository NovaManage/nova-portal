import { NextResponse, type NextRequest } from 'next/server';
import { createHash } from 'crypto';
import { supabaseServer } from '@/lib/supabase/server';
import { aiReadRefusal } from '@/lib/api-guard';
import { budget, AiUnavailable } from '@/lib/ai';
import { compareOffers, READING_VERSION } from '@/lib/ai-quote';
import { listsFor, downloadStored, readPdf } from '@/lib/quote-read-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

/** Bumped when the comparison's prompt or inputs change shape. */
const COMPARE_VERSION = 1;

const money = (n: number | null | undefined) =>
  n == null ? 'not recorded' : `$${Number(n).toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Holds one quote against the expiring policy and every other quote received.
 *
 * It runs on its own after a quote is saved with a document, and again on
 * request. Three things keep it inside the month's budget:
 *
 *  - It works from readings already made, not from the documents, so each file
 *    is read once and the comparison is a few thousand tokens of JSON.
 *  - The expiring policy is read the first time a comparison needs it and never
 *    again for that file — the reading is kept against the file's hash.
 *  - The answer is kept against a hash of everything it was given. Asked again
 *    with nothing changed, it costs nothing; a new quote arriving makes the
 *    others' comparisons out of date, but they are only re-run when asked.
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await supabaseServer();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    const refused = await aiReadRefusal(sb, 'insurance.renewals');
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const quoteId = String(body?.quote_id ?? '');
    const force = body?.force === true;
    const checkOnly = body?.check_only === true;
    if (!quoteId) return NextResponse.json({ error: 'Which quote?' }, { status: 400 });

    const { data: q0 } = await sb.from('renewal_quotes').select('cycle_id').eq('id', quoteId)
      .maybeSingle();
    if (!q0) return NextResponse.json({ error: 'That quote is not on file.' }, { status: 404 });

    const { data: cycle } = await sb.from('renewal_cycles_seen')
      .select(`id, policy_id, incumbent_premium, expiration_date,
               policies:policies_seen(id, policy_number, policy_type_id, total_premium, effective_date,
                 expiration_date, carriers(name), brokerages(name), policy_types(name),
                 policy_allocations:policy_allocations_seen(ended_date, properties(name))),
               renewal_quotes(id, is_incumbent, status, premium, taxes_and_fees, coverage,
                 additional_insured, notes, brokerages(name), carriers(name),
                 quote_exclusions(exclusions(name)),
                 quote_sublimits(amount, sublimits(name)))`)
      .eq('id', q0.cycle_id).single();
    const pol: any = (cycle as any).policies;
    const quotes: any[] = (cycle as any).renewal_quotes ?? [];
    const quote = quotes.find((q) => q.id === quoteId);
    const lists = await listsFor(sb, pol?.policy_type_id ?? null);

    /* The readings: each quote's own, newest first — found through the documents
       attached to it, since one proposal can be attached to more than one quote. */
    const { data: docRows } = await sb.from('quote_documents')
      .select('quote_id, reading_id, uploaded_at').in('quote_id', quotes.map((q) => q.id))
      .not('reading_id', 'is', null).order('uploaded_at', { ascending: false });
    const readingIds = [...new Set((docRows ?? []).map((d: any) => d.reading_id))];
    const { data: readingRows } = await sb.from('document_readings')
      .select('id, source_id, source_table, findings, read_at, prompt_version')
      .or([`source_id.in.(${quotes.map((q) => q.id).join(',')})`,
        ...(readingIds.length ? [`id.in.(${readingIds.join(',')})`] : [])].join(','))
      .order('read_at', { ascending: false });
    const readingOf = (id: string) => {
      const viaDoc = (docRows ?? []).find((d: any) => d.quote_id === id)?.reading_id;
      return (readingRows ?? []).find((r: any) => r.id === viaDoc)
        ?? (readingRows ?? []).find((r: any) => r.source_table !== 'policies' && r.source_id === id)
        ?? null;
    };

    /* The expiring policy, read once from its own document. */
    const { data: polDocs } = await sb.from('policy_documents')
      .select('storage_path, file_name, kind, uploaded_at').eq('policy_id', pol.id)
      .eq('active', true).order('uploaded_at', { ascending: false });
    const polDoc = (polDocs ?? []).find((d: any) => d.kind === 'policy') ?? (polDocs ?? [])[0];
    let expiring: { id: string | null; findings: any } | null = null;
    let expiringNote: string | null = null;
    if (polDoc) {
      const { data: seen } = await sb.from('document_readings')
        .select('id, findings').eq('storage_path', polDoc.storage_path)
        .eq('prompt_version', READING_VERSION).maybeSingle();
      if (seen) expiring = { id: seen.id, findings: seen.findings };
      else if (!checkOnly) {
        try {
          const bytes = await downloadStored(sb, polDoc.storage_path);
          const r: any = await readPdf(sb, { bytes, fileName: polDoc.file_name, lists,
            quoteId: null, storagePath: polDoc.storage_path });
          if (r.ai) {
            expiring = { id: r.readingId, findings: r.ai };
            if (r.readingId) {
              await sb.from('document_readings').update({
                source_table: 'policies', source_id: pol.id, storage_path: polDoc.storage_path,
              }).eq('id', r.readingId);
            }
          } else expiringNote = r.aiUnavailable ?? null;
        } catch (e: any) { expiringNote = e.message; }
      }
    } else {
      expiringNote = 'The expiring policy is not attached to its record, so only what the '
        + 'portal records about it was compared.';
    }

    const incumbent = quotes.find((q) => q.is_incumbent);
    /* The policy's own premium is Policies › Money and accruals, and what the model writes is stored
       and shown to everyone on the renewal: it is never sent. Quotes are weighed against the
       incumbent broker's quote (security review H2). */
    const base = incumbent?.premium != null ? Number(incumbent.premium) : 0;
    const recorded = (q: any) => [
      `broker ${q.brokerages?.name ?? 'not named'}${q.is_incumbent ? ' (the current broker)' : ''}`,
      `carrier ${q.carriers?.name ?? 'not stated'}`,
      `status ${q.status}`,
      `premium ${money(q.premium)}`,
      q.taxes_and_fees != null ? `of which taxes and fees ${money(q.taxes_and_fees)}` : '',
      `Nova as additional insured: ${q.additional_insured === true ? 'yes'
        : q.additional_insured === false ? 'no' : 'not confirmed'}`,
      (q.quote_exclusions ?? []).length
        ? `exclusions recorded: ${(q.quote_exclusions ?? []).map((x: any) => x.exclusions?.name)
            .filter(Boolean).join(', ')}` : '',
      (q.quote_sublimits ?? []).length
        ? `sub-limits recorded: ${(q.quote_sublimits ?? []).map((x: any) =>
            `${x.sublimits?.name} ${money(x.amount)}`).join(', ')}` : '',
      q.notes ? `notes: ${String(q.notes).replace(/\s+/g, ' ').slice(0, 2000)}` : '',
    ].filter(Boolean).join('; ');
    const label = (q: any) => `${q.brokerages?.name ?? 'Unnamed broker'}`
      + `${q.carriers?.name ? ` / ${q.carriers.name}` : ''}${q.is_incumbent ? ' (current broker)' : ''}`;

    const others = quotes.filter((q) => q.id !== quoteId
      && ['received', 'revised'].includes(q.status)).slice(0, 6);
    const arithmetic = [quote, ...others].map((q) => {
      if (q.premium == null) return `- ${label(q)}: no premium yet`;
      if (!base) return `- ${label(q)}: ${money(q.premium)}`;
      const d = Number(q.premium) - base;
      return `- ${label(q)}: ${money(q.premium)}, ${money(Math.abs(d))} `
        + `${d < 0 ? 'below' : d > 0 ? 'above' : 'the same as'} the current broker's figure`
        + (base ? ` (${Math.abs((d / base) * 100).toFixed(1)}%)` : '');
    }).join('\n');

    const inputs = {
      v: COMPARE_VERSION,
      offered: readingOf(quoteId)?.id ?? null, offeredRecorded: recorded(quote),
      expiring: expiring?.id ?? null,
      others: others.map((q) => [readingOf(q.id)?.id ?? null, recorded(q)]),
      standards: lists.st.map((s: any) => [s.id, s.name, s.requirement, s.severity]),
    };
    const hash = createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 32);

    const { data: existing } = await sb.from('renewal_comparisons')
      .select('*').eq('quote_id', quoteId).maybeSingle();
    if (existing && (existing.input_hash === hash || checkOnly) && !force) {
      return NextResponse.json({ comparison: existing.findings, cached: true, cost: 0,
        stale: existing.input_hash !== hash, written_at: existing.written_at });
    }
    if (checkOnly) return NextResponse.json({ comparison: null, stale: true });

    const b = await budget(sb);
    if (!b.ok) return NextResponse.json({ error: b.reason }, { status: 503 });

    const props = (pol.policy_allocations ?? []).filter((a: any) => !a.ended_date)
      .map((a: any) => a.properties?.name).filter(Boolean);
    const res = await compareOffers({
      offered: { label: label(quote), reading: readingOf(quoteId)?.findings ?? null,
        recorded: recorded(quote) },
      expiring: {
        reading: expiring?.findings ?? null,
        recorded: `${pol.policy_types?.name ?? 'policy'} ${pol.policy_number}, `
          + `${pol.carriers?.name ?? 'carrier not recorded'}, through `
          + `${pol.brokerages?.name ?? 'no brokerage recorded'}, ${pol.effective_date} to `
          + `${pol.expiration_date}, covering `
          + `${props.join(', ') || 'no property recorded'}`
          + (expiringNote ? `. Note: ${expiringNote}` : ''),
      },
      others: others.map((q) => ({ label: label(q), reading: readingOf(q.id)?.findings ?? null,
        recorded: recorded(q) })),
      standards: lists.st,
      arithmetic,
      ref: { table: 'renewal_quotes', id: quoteId },
    });

    await sb.from('renewal_comparisons').upsert({
      cycle_id: (cycle as any).id, quote_id: quoteId, input_hash: hash,
      findings: res.data, model: res.model, cost_usd: Number(res.cost.toFixed(4)),
      written_at: new Date().toISOString(),
    }, { onConflict: 'quote_id' });

    /* Standards the comparison could settle fill the quote's checklist — but only
       where nobody has answered by hand. */
    const { data: answered } = await sb.from('quote_standards')
      .select('standard_id').eq('quote_id', quoteId);
    const have = new Set((answered ?? []).map((r: any) => r.standard_id));
    const fill = res.data.standards
      .filter((s) => lists.st.some((x: any) => x.id === s.id) && !have.has(s.id))
      .map((s) => ({ quote_id: quoteId, standard_id: s.id, status: s.status,
        note: s.evidence ? `Claude: ${s.evidence}`.slice(0, 500) : null }));
    if (fill.length) await sb.from('quote_standards').insert(fill);

    return NextResponse.json({ comparison: res.data, cached: false,
      cost: Number(res.cost.toFixed(4)), spent: Number((b.spent + res.cost).toFixed(2)),
      cap: b.cap });
  } catch (e: any) {
    return NextResponse.json({
      error: e instanceof AiUnavailable ? e.message
        : `The comparison did not come back: ${String(e?.message ?? e).slice(0, 200)}`,
    }, { status: e instanceof AiUnavailable ? 503 : 500 });
  }
}
