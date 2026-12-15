/**
 * The one way the portal writes to Fingercheck: adding, changing and deleting a punch from the time
 * card in the portal (owner, Nov 23 2026). Everything else about Fingercheck stays read-only
 * (lib/fingercheck.ts refuses any method but GET).
 *
 * Three calls and nothing else, by construction: AddPunch, EditPunch and DeletePunch. Off unless
 * FINGERCHECK_ENABLE_WRITES is "true" on the server, as Rent Manager's writes are with
 * RM_ENABLE_POSTING. Called only by lib/payroll-punch-actions, after its checks, with the change
 * already written to payroll_punch_edits. Server only: the key and the secret travel in headers and
 * are never logged, stored or returned.
 */

const BASE = 'https://developer.fingercheck.com/api/';

const CALLS = {
  add: { method: 'POST', path: 'v1/Punch/AddPunch' },
  edit: { method: 'POST', path: 'v1/Punch/EditPunch' },
  delete: { method: 'DELETE', path: 'v1/Punch/DeletePunch' },
} as const;

export type PunchWrite = keyof typeof CALLS;

/* "true" in any case, with stray spaces forgiven ("True ", typed into Vercel); anything else is off. */
export const fingercheckWritesEnabled = () => (process.env.FINGERCHECK_ENABLE_WRITES ?? '').trim().toLowerCase() === 'true';

// Not an action's answer: Fingercheck's own reply to one write (status, text, punch id), read by the punch actions.
export type WriteResult = { ok: boolean; status: number | null; text: string; punchId: string | null };

export async function writePunch(kind: PunchWrite, body: Record<string, unknown>): Promise<WriteResult> {
  if (!fingercheckWritesEnabled()) {
    return { ok: false, status: null, text: 'Changing punches in Fingercheck is switched off on this server (FINGERCHECK_ENABLE_WRITES).', punchId: null };
  }
  if (!process.env.FINGERCHECK_API_KEY || !process.env.FINGERCHECK_CLIENT_SECRET) {
    return { ok: false, status: null, text: 'The portal has no Fingercheck key on this server.', punchId: null };
  }
  const call = CALLS[kind];
  if (!call) return { ok: false, status: null, text: 'Not a punch change.', punchId: null };
  try {
    const res = await fetch(`${BASE}${call.path}`, {
      method: call.method,
      headers: {
        APIKEY: process.env.FINGERCHECK_API_KEY,
        ClientSecretKey: process.env.FINGERCHECK_CLIENT_SECRET,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    const raw = await res.text();
    // An added punch's id, when Fingercheck sends one back (a GUID anywhere in its answer).
    const punchId = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(raw)?.[0] ?? null;
    return { ok: res.ok, status: res.status, text: raw.replace(/\s+/g, ' ').slice(0, 500), punchId };
  } catch (e: any) {
    return { ok: false, status: null, text: String(e?.message ?? e).slice(0, 300), punchId: null };
  }
}
