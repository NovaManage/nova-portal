import { NextResponse } from 'next/server';

/**
 * A file the run offers that cannot be handed over (owner, Dec 8 2026: a refused download showed raw JSON
 * in a browser tab, with no way back). Opened from a link, the person is sent back to the run's step the
 * file belongs to, where the reason shows as a problem with its fix (RunGuide reads `failed`). A caller that
 * asked for data, not a page, still gets the reason as JSON with its status.
 */
export function downloadRefused(req: Request, runId: string, status: number, error: string, step?: string,
  extra: Record<string, unknown> = {}) {
  const wantsPage = /text\/html/.test(req.headers.get('accept') ?? '');
  if (!wantsPage) return NextResponse.json({ error, ...extra }, { status });
  const to = new URL(`/payroll/runs/${encodeURIComponent(runId)}`, req.url);
  if (step) to.searchParams.set('step', step);
  to.searchParams.set('failed', error.slice(0, 400));
  return NextResponse.redirect(to, 303);
}
