/**
 * The Collections morning, one step at a time, inside the server's time limit.
 *
 * Until Dec 23 2026 the morning was one run of about four minutes on a server that stops it at five: on a long
 * morning it was cut off wherever it was, so the lead's email did not go and the payments check did not finish
 * (Dec 15, 16 and 23), and Rent Manager's login stayed held for the jobs after it. Now a step starts only with
 * the time it needs still left, each finished step is kept, and the schedule's next call (three each morning)
 * carries on from there.
 *
 * The record is a row of collections_mail_log, `morning:<day>`, beside the emails sent once that day.
 */
type Db = any;

/** The server stops a run at 300 seconds and the scheduler hangs up at 290: the morning ends before both. */
export const MORNING_MS = 275_000;
/** The schedule calls this many times a morning (scripts/sql/2027-02-10-collections-morning-in-parts.sql). */
export const MORNING_CALLS = 3;

export type MorningState = {
  /** Steps finished today. */
  done: string[];
  /** Steps begun today: one begun and not done was cut off or failed, and is run again. */
  started: string[];
  /** Calls made today. */
  tries: number;
  /** Review tenants whose new calls are still to be read with their notes. */
  reread?: string[];
  /** How many of the day's tenants still have their phone calls to read, after the emails. */
  callsLeft?: number;
};

export type MorningStep = {
  key: string;
  /** Started only with at least this long left; a fresh call has MORNING_MS. */
  needMs: number;
  /** Nice to have: left undone at the last call, it waits for tomorrow and is not a failure. */
  optional?: boolean;
  /** Returns false when it stopped at its time with more to do. */
  run: () => Promise<boolean | void>;
};

/**
 * Runs what is not done yet, in order. With too little time for a step, it and every step after it wait for the
 * next call, so the email never goes before the reads it is written from. A step that fails is told (`onError`),
 * does not stop the ones after it (as before), and is tried again by the next call. Returns the steps left.
 */
export async function runMorning(steps: MorningStep[], state: MorningState, o: {
  endsAt: number; save: (s: MorningState) => Promise<void>; onError: (key: string, e: any) => void;
  /** Whether an error only means the time ran out. */
  outOfTime?: (e: any) => boolean; now?: () => number;
}): Promise<string[]> {
  const now = o.now ?? Date.now;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (state.done.includes(st.key)) continue;
    const rest = () => steps.slice(i).filter((x) => !state.done.includes(x.key)).map((x) => x.key);
    if (o.endsAt - now() < st.needMs) return rest();
    if (!state.started.includes(st.key)) { state.started.push(st.key); await o.save(state); }
    try {
      if (await st.run() === false) { await o.save(state); return rest(); }   // keeps how far it got
    } catch (e: any) {
      if (o.outOfTime?.(e)) return rest();
      o.onError(st.key, e);
      continue;
    }
    state.done.push(st.key);
    await o.save(state);
  }
  return [];
}

/** What is said when the last call still leaves work; null when it doesn't, or when a later call will do it. */
export function leftOver(steps: MorningStep[], left: string[], tries: number): string | null {
  if (tries < MORNING_CALLS) return null;
  const must = left.filter((k) => !steps.find((s) => s.key === k)?.optional);
  return must.length ? `Not finished after ${tries} calls this morning: ${must.join(', ')}.` : null;
}

/** Today's record, with this call counted. A read that fails stops the morning: guessing could repeat it. */
export async function openMorning(db: Db, today: string): Promise<{ state: MorningState; save: (s: MorningState) => Promise<void> }> {
  const key = `morning:${today}`;
  const { data, error } = await db.from('collections_mail_log').select('detail').eq('key', key).maybeSingle();
  if (error) throw new Error(`The morning's record could not be read (${error.message}).`);
  const was = data?.detail ?? {};
  const state: MorningState = { done: was.done ?? [], started: was.started ?? [], tries: (was.tries ?? 0) + 1, reread: was.reread ?? [], callsLeft: was.callsLeft ?? 0 };
  const save = async (s: MorningState) => {
    const { error: e } = await db.from('collections_mail_log').upsert({ key, recipients: '', detail: s }, { onConflict: 'key' });
    if (e) throw new Error(`The morning's record could not be kept (${e.message}).`);
  };
  await save(state);
  return { state, save };
}
