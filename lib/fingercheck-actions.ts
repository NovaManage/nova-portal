'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { fingercheckGet, PROBE_CALLS } from '@/lib/fingercheck';

export type ProbeLine = {
  key: string;
  status: number | null;
  rowCount: number | null;
  outcome: 'ok' | 'empty' | 'failed';
};

/**
 * Calls each endpoint once and says what came back: the status and how many
 * records. Nothing is stored — the responses are read and dropped — so the
 * test leaves no copy of anyone's data behind.
 *
 * Needs Test the Fingercheck connection. Reads only: the client underneath refuses anything that is not
 * a GET on its allow-list.
 */
export async function runFingercheckProbe():
  Promise<{ ok: true; lines: ProbeLine[] } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['payroll.fingercheck_diagnostics', 'allow']]);
  if (refused) return { ok: false, error: refused };

  const lines: ProbeLine[] = [];
  for (const call of PROBE_CALLS) {
    let status: number | null = null;
    let rowCount: number | null = null;

    try {
      const r = await fingercheckGet(call.key, call.path, call.query ?? {});
      ({ status, rowCount } = r);
    } catch {
      // No answer, or refused by the allow-list: shown as failed.
    }

    const okStatus = status !== null && status >= 200 && status < 300;
    lines.push({
      key: call.key, status, rowCount,
      outcome: !okStatus ? 'failed' : (rowCount ?? 0) === 0 ? 'empty' : 'ok',
    });
  }

  return { ok: true, lines };
}
