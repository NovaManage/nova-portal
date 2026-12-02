/**
 * The Fingercheck pull cleanup's rule, stated once more in TypeScript beside the readers it must not
 * change (owner, Nov 26 2026; scripts/sql/2026-11-26-fingercheck-pulls-cleanup.sql private.fc_pulls_to_drop
 * is the rule that runs). scripts/test-fingercheck-prune.mts holds this statement to the readers' own picks
 * and code, and scripts/sql/test-fingercheck-prune.sql holds the SQL to the same expectations.
 */

export type Pull = { id: string; pulled_at: number; mode: string; kind: string };
export type Run = { status: string; closed_at: number | null };
export const DAY = 86_400_000;

/** Newest first, as every reader orders a run's pulls. */
export const newestFirst = (pulls: Pull[]) => [...pulls].sort((a, b) => b.pulled_at - a.pulled_at || a.id.localeCompare(b.id));

/** The ids the cleanup deletes from one run's pulls. */
export function pullsToDrop(pulls: Pull[], run: Run, now: number, openDays = 7, closedDays = 30): Set<string> {
  const out = new Set<string>();
  if (run.status === 'closed' && (run.closed_at == null || run.closed_at >= now - closedDays * DAY)) return out;
  if (new Set(pulls.map((p) => p.pulled_at)).size !== pulls.length) return out;
  const r = newestFirst(pulls);
  const first = (n: number, ok: (p: Pull) => boolean) => { const i = r.slice(0, n).findIndex(ok); return i < 0 ? null : i + 1; };
  const est12 = first(12, (p) => p.mode === 'estimate');
  const est40 = first(40, (p) => p.mode === 'estimate' && p.kind === 'estimate');
  const prev40 = first(40, (p) => p.mode !== 'estimate' && p.kind === 'preview');
  const act40 = first(40, (p) => p.mode !== 'estimate' && p.kind === 'actual');
  const anyEst40 = first(40, (p) => p.mode === 'estimate');
  /* The newest stretch down to the deepest pull any reader picks is kept whole: a gap in it would let an
     older kept pull slide into a reader's window sooner, once the run is pulled again. */
  const keep = Math.max(1, ...[est12, est40, prev40, act40, anyEst40].filter((x): x is number => x != null));
  r.forEach((p, i) => {
    if (i + 1 <= keep) return;
    if (run.status !== 'closed' && p.pulled_at >= now - openDays * DAY) return;
    out.add(p.id);
  });
  return out;
}

/**
 * What each reader picks from a run's pulls (Nov 26 2026), in the readers' own words:
 *  - latest: every page, the figures' latest pull (lib/payroll-run-inputs.ts and the rest: limit(1));
 *  - estimate: lib/payroll-run-inputs.ts, the newest with mode 'estimate' in its latest 12;
 *  - compare: app/payroll/runs/[id]/compare latestOf, in its latest 40;
 *  - any: the guide, whether there is a pull at all.
 */
export function readerPicks(pulls: Pull[]) {
  const r = newestFirst(pulls);
  const latestOf = (want: string) => r.slice(0, 40).find((s) =>
    !(want === 'estimate' ? s.mode !== 'estimate' : s.mode === 'estimate') && s.kind === want)?.id ?? null;
  return {
    latest: r[0]?.id ?? null,
    estimate: r.slice(0, 12).find((s) => s.mode === 'estimate')?.id ?? null,
    compare: { estimate: latestOf('estimate'), preview: latestOf('preview'), actual: latestOf('actual') },
    any: r.slice(0, 40).length > 0,
  };
}

/* A seeded random number generator, so a failure can be run again. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}
export const NOW = Date.parse('2026-11-26T12:00:00Z');

/** A run's history: estimates while the period runs, then preview, then actual, with stray kinds mixed in. */
export function history(seed: number): { pulls: Pull[]; run: Run } {
  const r = rng(seed);
  const n = r.int(1, 120);
  const start = NOW - r.int(0, 90) * DAY;
  const pulls: Pull[] = [];
  for (let i = 0; i < n; i++) {
    const at = start + i * r.int(2, 600) * 60_000;
    const phase = i / n;
    const mode = r.next() < 0.15 ? r.pick(['estimate', 'preview', 'actual', 'mixed'])
      : phase < 0.5 ? 'estimate' : phase < 0.7 ? 'preview' : 'actual';
    // A pull's kind is worked out from its checks: an estimate has none; the rest are usually what was stored.
    const kind = mode === 'estimate' ? 'estimate' : r.next() < 0.1 ? r.pick(['preview', 'actual', 'mixed']) : mode;
    pulls.push({ id: `p${seed}-${String(i).padStart(3, '0')}`, pulled_at: at, mode, kind });
  }
  const closed = r.next() < 0.6;
  const last = Math.max(...pulls.map((p) => p.pulled_at));
  return { pulls, run: { status: closed ? 'closed' : r.pick(['open', 'approved', 'posted']), closed_at: closed ? (r.next() < 0.1 ? null : last + r.int(0, 60) * DAY) : null } };
}

