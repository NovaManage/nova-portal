/**
 * One way to change a run's guide state, and it never loses a change.
 *
 * The state is one JSON document that several things write: a person ticking an
 * item, the watcher every two minutes, the approver's answer from his link. Each used to
 * read the whole document, change its part, and write the whole document back —
 * so two writing at the same moment left only the second one's, and a tick, a
 * "processed" or an approval could vanish.
 *
 * Every write now carries the revision it was read at and is taken only if the
 * row is still at that revision; otherwise it is read again and the change made
 * afresh. `touch: false` leaves updated_at alone, for the watcher's own
 * bookkeeping, which is not a change to the run.
 */
export async function changeGuideState(db: any, runId: string, change: (state: any) => void,
  opts: { touch?: boolean } = {}): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: g, error: readError } = await db.from('payroll_run_guide')
      .select('state, rev').eq('run_id', runId).maybeSingle();
    if (readError) return readError.message;

    const state = structuredClone(g?.state ?? {});
    change(state);
    if (g && JSON.stringify(state) === JSON.stringify(g.state ?? {})) return null;

    const now = new Date().toISOString();
    if (!g) {
      const { error } = await db.from('payroll_run_guide').insert({ run_id: runId, state, rev: 1, updated_at: now });
      if (!error) return null;
      if (error.code !== '23505') return error.message;   // someone made the row first: read it and go again
      continue;
    }
    const rev = Number(g.rev ?? 0);
    const { data: took, error } = await db.from('payroll_run_guide')
      .update({ state, rev: rev + 1, ...(opts.touch === false ? {} : { updated_at: now }) })
      .eq('run_id', runId).eq('rev', rev).select('run_id');
    if (error) return error.message;
    if (took?.length) return null;
  }
  return 'The run was being changed by someone else at the same moment. Try again.';
}
