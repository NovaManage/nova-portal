/**
 * What a renewal hands to the new policy it entered (owner, Dec 2 2026), from the server actions that
 * enter it, attach a binder or close the renewal. Not a server action itself: each caller has already
 * asked refusal() for what it does, and the database's own rules still decide each write.
 *
 *   fileBinders      the binder (and a corrected one) is filed on the new policy too, as a binder, so the
 *                    new policy's Documents show it while the issued policy is awaited. It shares the file;
 *                    it does not count as the policy document (lib/doc-limit, v_import_completeness).
 *   recordAgreed     what was agreed (the chosen quote's exclusions, sub-limits, standards, Nova as
 *                    additional insured, and the broker's answers to its review) is kept on the new policy
 *                    (policy_coverage_terms), so next year's review starts from it.
 */

/** The new policies entered for a renewal: every successor of the policy it renews, a property move aside. */
async function successorsOf(sb: any, cycleId: string): Promise<{ policyId: string; chosenId: string | null; ids: string[] }> {
  const { data: c } = await sb.from('renewal_cycles_seen').select('policy_id, chosen_quote_id').eq('id', cycleId).maybeSingle();
  if (!c) return { policyId: '', chosenId: null, ids: [] };
  const { data: links } = await sb.from('policy_links').select('successor_id')
    .eq('predecessor_id', c.policy_id).neq('kind', 'property_move');
  return { policyId: c.policy_id, chosenId: c.chosen_quote_id, ids: (links ?? []).map((l: any) => l.successor_id) };
}

/**
 * Files the chosen quote's binders on each new policy that does not have them yet. Never stops the caller;
 * returns what went wrong, in words, for the caller to pass on (owner's reviewers, Dec 2 2026: it was silent).
 */
export async function fileBinders(sb: any, cycleId: string): Promise<string | null> {
  try {
    const { chosenId, ids } = await successorsOf(sb, cycleId);
    if (!chosenId || !ids.length) return null;
    const { data: binders } = await sb.from('quote_documents').select('file_name, storage_path, uploaded_at')
      .eq('quote_id', chosenId).eq('kind', 'binder');
    if (!binders?.length) return null;
    const { data: have } = await sb.from('policy_documents').select('policy_id, storage_path')
      .in('policy_id', ids).in('storage_path', binders.map((b: any) => b.storage_path));
    const had = new Set((have ?? []).map((h: any) => `${h.policy_id}|${h.storage_path}`));
    const who = sb.auth ? (await sb.auth.getUser()).data?.user?.id ?? null : null;
    const rows = ids.flatMap((pid) => binders.filter((b: any) => !had.has(`${pid}|${b.storage_path}`)).map((b: any) => ({
      policy_id: pid, kind: 'binder', file_name: b.file_name, storage_path: b.storage_path, active: true,
      notes: 'The binder, filed from the renewal', uploaded_by: who,
    })));
    if (rows.length) {
      const { error } = await sb.from('policy_documents').insert(rows);
      // The binder stays on the quote; it just isn't on the new policy's Documents.
      if (error) return `The binder is on the quote but could not be filed on the new policy (${error.message}).`;
    }
    return null;
  } catch (e: any) { return `The binder could not be filed on the new policy (${e?.message ?? e}).`; }
}

/**
 * Keeps the terms agreed on the chosen quote on each new policy (written again at close, with any later answers).
 * Returns what went wrong, in words, or null.
 */
export async function recordAgreed(sb: any, cycleId: string): Promise<string | null> {
  try {
    const { chosenId, ids } = await successorsOf(sb, cycleId);
    if (!chosenId || !ids.length) return null;
    const { data: q } = await sb.from('renewal_quotes').select(`id, additional_insured,
        quote_exclusions(exclusion_id, exclusions(name)), quote_sublimits(sublimit_id, amount, sublimits(name)),
        quote_standards(standard_id, status, coverage_standards(name)),
        quote_review_answers(point_key, point_text, outcome, note, answered_at)`)
      .eq('id', chosenId).maybeSingle();
    if (!q) return null;
    const who = sb.auth ? (await sb.auth.getUser()).data?.user?.id ?? null : null;
    const row = {
      quote_id: q.id, cycle_id: cycleId,
      exclusions: (q.quote_exclusions ?? []).map((x: any) => ({ id: x.exclusion_id, name: x.exclusions?.name ?? '' })),
      sublimits: (q.quote_sublimits ?? []).map((x: any) => ({ id: x.sublimit_id, name: x.sublimits?.name ?? '',
        amount: x.amount == null ? null : Number(x.amount) })),
      standards: (q.quote_standards ?? []).map((x: any) => ({ id: x.standard_id, name: x.coverage_standards?.name ?? '', status: x.status })),
      additional_insured: q.additional_insured,
      answers: (q.quote_review_answers ?? []).filter((a: any) => a.outcome !== 'open')
        .map((a: any) => ({ point: a.point_text, key: a.point_key, outcome: a.outcome, note: a.note, at: a.answered_at })),
      recorded_at: new Date().toISOString(), recorded_by: who,
    };
    const { data: kept, error } = await sb.from('policy_coverage_terms')
      .upsert(ids.map((pid) => ({ policy_id: pid, ...row })), { onConflict: 'policy_id' }).select('policy_id');
    // Kept for next year's review; the renewal does not stop on it, but says so.
    if (error || (kept ?? []).length < ids.length) {
      return `What was agreed could not be kept on the new policy for next year's review${error ? ` (${error.message})` : ''}.`;
    }
    return null;
  } catch (e: any) { return `What was agreed could not be kept on the new policy (${e?.message ?? e}).`; }
}

/**
 * Renewals whose issued policy is on file but not yet checked against the chosen quote, for Today: they
 * do not close by themselves until it is (closeFinishedRenewals), so they are named where someone looks.
 */
export async function issuedNotChecked(sb: any): Promise<{ cycleId: string; policyNumber: string }[]> {
  const { data: open } = await sb.from('renewal_cycles_seen')
    .select('id, policy_id, chosen_quote_id, policies:policies_seen(policy_number)')
    .is('closed_at', null).neq('stage', 'abandoned').not('chosen_quote_id', 'is', null);
  if (!open?.length) return [];
  const [{ data: qs }, { data: links }] = await Promise.all([
    sb.from('renewal_quotes').select('id, policy_check').in('id', open.map((c: any) => c.chosen_quote_id)),
    sb.from('policy_links').select('predecessor_id, successor_id').in('predecessor_id', open.map((c: any) => c.policy_id))
      .neq('kind', 'property_move'),
  ]);
  const succ = (links ?? []).map((l: any) => l.successor_id);
  const { data: docs } = succ.length
    ? await sb.from('policy_documents').select('policy_id').in('policy_id', succ).eq('active', true).eq('kind', 'policy')
    : { data: [] as any[] };
  const filed = new Set((docs ?? []).map((d: any) => d.policy_id));
  return open.filter((c: any) => {
    const checked = !!(qs ?? []).find((q: any) => q.id === c.chosen_quote_id)?.policy_check?.accepted;
    // Every new policy's issued policy in (a package split into two needs both), as the renewal's own page counts it.
    const mine = (links ?? []).filter((l: any) => l.predecessor_id === c.policy_id);
    const issued = mine.length > 0 && mine.every((l: any) => filed.has(l.successor_id));
    return issued && !checked;
  }).map((c: any) => ({ cycleId: c.id, policyNumber: c.policies?.policy_number ?? 'A policy' }));
}
