import { NextResponse, type NextRequest } from 'next/server';
import { createHash } from 'crypto';
import { supabaseServer } from '@/lib/supabase/server';
import { aiReadRefusal } from '@/lib/api-guard';
import { budget, AiUnavailable } from '@/lib/ai';
import { READING_VERSION } from '@/lib/ai-quote';
import { compareSideBySide, SIDE_BY_SIDE_VERSION } from '@/lib/ai-side-by-side';
import { listsFor, downloadStored, readPdf } from '@/lib/quote-read-run';
import { sideBySideQuotes, sideBySideSig, quoteTitle } from '@/lib/renewal-flow';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const money = (n: number | null | undefined) =>
  n == null ? 'not recorded' : `$${Number(n).toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Every quote received on a renewal, side by side with the expiring policy, in one
 * reading: a headline, a short table and one list of questions per broker.
 *
 * Like the single-quote comparison it works from readings already made, and keeps
 * its answer against a hash of what it was given, so opening the page again costs
 * nothing until a quote, a price or a document changes.
 */
export async function POST(req: NextRequest) {
  try {
    const sb = await supabaseServer();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    const refused = await aiReadRefusal(sb, 'insurance.renewals');
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const cycleId = String(body?.cycle_id ?? '');
    const force = body?.force === true;
    if (!cycleId) return NextResponse.json({ error: 'Which renewal?' }, { status: 400 });

    const { data: cycle } = await sb.from('renewal_cycles_seen')
      .select(`id, policy_id, incumbent_premium, expiration_date,
               policies:policies_seen!renewal_cycles_policy_id_fkey(id, policy_number, policy_type_id,
                 total_premium, effective_date, expiration_date, carriers(name),
                 brokerages(name), policy_types(name),
                 policy_allocations:policy_allocations_seen(ended_date, properties(name))),
               renewal_quotes(id, is_incumbent, status, premium, taxes_and_fees, coverage,
                 additional_insured, notes, brokerage_id, brokerages(name), carriers(name),
                 quote_documents(file_name, kind, uploaded_at),
                 quote_exclusions(exclusions(name)),
                 quote_sublimits(amount, sublimits(name)))`)
      .eq('id', cycleId).maybeSingle();
    if (!cycle) return NextResponse.json({ error: 'That renewal is not on file.' }, { status: 404 });
    const pol: any = (cycle as any).policies;
    const all: any[] = (cycle as any).renewal_quotes ?? [];
    const quotes = sideBySideQuotes(all);
    if (!quotes.length) {
      return NextResponse.json({ error: 'No quote with a price has come in yet.' }, { status: 400 });
    }
    const sig = sideBySideSig(all);
    const lists = await listsFor(sb, pol?.policy_type_id ?? null);

    /* Each quote's reading, found through its documents first. */
    const ids = quotes.map((q) => q.id);
    const { data: docRows } = await sb.from('quote_documents')
      .select('quote_id, reading_id, uploaded_at').in('quote_id', ids)
      .not('reading_id', 'is', null).order('uploaded_at', { ascending: false });
    const readingIds = [...new Set((docRows ?? []).map((d: any) => d.reading_id))];
    const { data: readingRows } = await sb.from('document_readings')
      .select('id, source_id, source_table, findings, read_at')
      .or([`source_id.in.(${ids.join(',')})`,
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
    } else {
      expiringNote = 'The expiring policy is not attached to its record; only what the portal '
        + 'records about it is known.';
    }

    const recorded = (q: any) => [
      `broker ${q.brokerages?.name ?? 'not named'}${q.is_incumbent ? ' (the current broker, renewing)' : ''}`,
      `carrier ${q.carriers?.name ?? 'not stated'}`,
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
      (q.quote_documents ?? []).length
        ? `documents attached (current): ${(q.quote_documents ?? []).map((d: any) =>
            `${d.file_name}${d.uploaded_at ? ` on ${String(d.uploaded_at).slice(0, 10)}` : ''}`).join(', ')}`
        : 'no document attached',
      q.notes ? `notes (may be older than the documents): ${String(q.notes).replace(/\s+/g, ' ').slice(0, 1500)}` : '',
    ].filter(Boolean).join('; ');

    const brokers = [...new Map(quotes.filter((q) => q.brokerage_id)
      .map((q) => [q.brokerage_id, { id: q.brokerage_id, name: q.brokerages?.name ?? 'Broker' }]))
      .values()];

    const inputs = {
      v: SIDE_BY_SIDE_VERSION,
      expiring: expiring?.id ?? null,
      quotes: quotes.map((q) => [q.id, readingOf(q.id)?.id ?? null, recorded(q)]),
      standards: lists.st.map((s: any) => [s.id, s.name, s.requirement, s.severity]),
    };
    const hash = createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 32);

    const { data: existing } = await sb.from('renewal_side_by_side')
      .select('*').eq('cycle_id', cycleId).maybeSingle();
    if (existing && existing.input_hash === hash && !force) {
      /* Nothing the model would see has changed; bring the page's signature up to date. */
      if (existing.findings?.sig !== sig) {
        const findings = { ...existing.findings, sig };
        await sb.from('renewal_side_by_side').update({ findings }).eq('cycle_id', cycleId);
        return NextResponse.json({ side: findings, cached: true, cost: 0 });
      }
      return NextResponse.json({ side: existing.findings, cached: true, cost: 0 });
    }

    const b = await budget(sb);
    if (!b.ok) return NextResponse.json({ error: b.reason }, { status: 503 });

    /* Read the expiring policy now if it never has been — once, then kept. */
    if (polDoc && !expiring) {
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

    const props = (pol.policy_allocations ?? []).filter((a: any) => !a.ended_date)
      .map((a: any) => a.properties?.name).filter(Boolean);
    const res = await compareSideBySide({
      expiring: {
        reading: expiring?.findings ?? null,
        recorded: `${pol.policy_types?.name ?? 'policy'} ${pol.policy_number}, `
          + `${pol.carriers?.name ?? 'carrier not recorded'}, through `
          + `${pol.brokerages?.name ?? 'no brokerage recorded'}, ${pol.effective_date} to `
          // Never the policy's own premium: what the model writes is shown to everyone on the renewal (review H2).
          + `${pol.expiration_date}, covering `
          + `${props.join(', ') || 'no property recorded'}`
          + (expiringNote ? `. Note: ${expiringNote}` : ''),
      },
      quotes: quotes.map((q) => ({ id: q.id, brokerage_id: q.brokerage_id ?? '',
        label: quoteTitle(q) + (q.is_incumbent ? ' (current broker’s renewal)' : ''),
        recorded: recorded(q), reading: readingOf(q.id)?.findings ?? null })),
      brokers,
      standards: lists.st,
      ref: { table: 'renewal_cycles', id: cycleId },
    });

    /* The hash is kept against what went in — the expiring reading may have just been made. */
    const finalHash = createHash('sha256')
      .update(JSON.stringify({ ...inputs, expiring: expiring?.id ?? null })).digest('hex').slice(0, 32);
    const findings = { ...res.data, sig };
    await sb.from('renewal_side_by_side').upsert({
      cycle_id: cycleId, input_hash: finalHash, findings, model: res.model,
      cost_usd: Number(res.cost.toFixed(4)), written_at: new Date().toISOString(),
    }, { onConflict: 'cycle_id' });

    /* Standards it could settle fill each quote's checklist, where nobody answered by hand. */
    const { data: answered } = await sb.from('quote_standards')
      .select('quote_id, standard_id').in('quote_id', ids);
    const have = new Set((answered ?? []).map((r: any) => `${r.quote_id}:${r.standard_id}`));
    const seen = new Set<string>();
    const fill = res.data.standards
      .filter((s) => lists.st.some((x: any) => x.id === s.standard_id))
      .filter((s) => {
        const k = `${s.quote_id}:${s.standard_id}`;
        if (have.has(k) || seen.has(k)) return false;
        seen.add(k); return true;
      })
      .map((s) => ({ quote_id: s.quote_id, standard_id: s.standard_id, status: s.status,
        note: s.evidence ? `Claude: ${s.evidence}`.slice(0, 500) : null }));
    if (fill.length) await sb.from('quote_standards').insert(fill);

    return NextResponse.json({ side: findings, cached: false,
      cost: Number(res.cost.toFixed(4)), spent: Number((b.spent + res.cost).toFixed(2)), cap: b.cap });
  } catch (e: any) {
    return NextResponse.json({
      error: e instanceof AiUnavailable ? e.message
        : `The side-by-side did not come back: ${String(e?.message ?? e).slice(0, 200)}`,
    }, { status: e instanceof AiUnavailable ? 503 : 500 });
  }
}
