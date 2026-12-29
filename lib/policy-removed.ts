/**
 * The properties taken off a policy part-way through its term, as its record shows them (owner, Dec 29 2026:
 * a removal has to be seen on the policy's own page, not only in its activity). A removed property keeps its
 * line in the breakdown, since its share is still part of the premium the policy was written for.
 */
export type RemovedProperty = {
  id: string; name: string; on: string;
  /** Its share of the premium; null when not entered, or not seen by this person. */
  premium: number | null;
  /** What came back for it: every write-off its removal made, and the true-up when the money came. Null when not seen. */
  returned: number | null;
  note: string | null;
  /** The policy it moved to, when the two are linked. */
  movedTo: { id: string; number: string } | null;
};

type Alloc = { id: string; premium?: string | number | null; ended_date?: string | null; endorsement_note?: string | null;
  properties?: { name?: string | null } | null; entities?: { name?: string | null } | null };
type Act = { kind: string; undone_at?: string | null; accrual_ids?: string[] | null; prior?: any };
type Entry = { id: string; allocation_id: string | null; source: string; amount: string | number };
type Next = { successor_id: string; kind: string; policy_number?: string | null; note?: string | null };

const cents = (n: unknown) => Math.round(Number(n) * 100);

export function removedProperties(allocs: Alloc[], actions: Act[], entries: Entry[], successors: Next[],
  seesMoney: boolean): RemovedProperty[] {
  const live = actions.filter((a) => !a.undone_at);
  return allocs.filter((a) => a.ended_date).map((a) => {
    const name = a.properties?.name ?? a.entities?.name ?? 'A property';
    // Only what its own removal posted: a cancellation of the whole policy later writes off other money.
    const mine = live.filter((x) => (x.kind === 'remove_property' && x.prior?.ended_allocation_id === a.id)
      || (x.kind === 'return_premium' && (x.prior?.return_for ?? []).includes(a.id)));
    const ids = new Set(mine.flatMap((x) => x.accrual_ids ?? []));
    const off = entries.filter((e) => e.allocation_id === a.id && ids.has(e.id)).reduce((t, e) => t + cents(e.amount), 0);
    const to = successors.find((s) => s.kind === 'property_move' && !!s.policy_number && namesIt(s.note, name));
    return { id: a.id, name, on: a.ended_date!,
      premium: seesMoney && a.premium != null ? Number(a.premium) : null,
      returned: seesMoney ? (off === 0 ? 0 : -off / 100) : null,
      note: a.endorsement_note ?? null, movedTo: to ? { id: to.successor_id, number: to.policy_number! } : null };
  }).sort((x, y) => x.on.localeCompare(y.on) || x.name.localeCompare(y.name));
}

/** Whether a move's note names this property: "12 Elm" is not "112 Elm Street". */
function namesIt(note: string | null | undefined, name: string): boolean {
  const list = String(note ?? '').split(/ moved onto this policy/)[0].split(', ').map((x) => x.trim());
  return list.includes(name);
}

/** A move's note with one more property on it: "A, B moved onto this policy". Null when it is already named. */
export function moveNote(was: string | null | undefined, names: string): string | null {
  const TAIL = ' moved onto this policy';
  const list = (was ?? '').endsWith(TAIL) ? was!.slice(0, -TAIL.length).split(', ').map((x) => x.trim()).filter(Boolean) : [];
  const more = names.split(', ').map((x) => x.trim()).filter((x) => x && !list.includes(x));
  return more.length ? `${[...list, ...more].join(', ')}${TAIL}` : null;
}
