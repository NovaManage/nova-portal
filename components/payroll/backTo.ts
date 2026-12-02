/**
 * "Back to the step": a page reached from a step of the run is handed `?back=` with the
 * step's address, so it can offer the way straight back instead of only "Back to Setup".
 * Only an address inside the payroll pages is taken; anything else is ignored.
 */
export function backTo(back: string | string[] | undefined | null): { href: string; label: string } | null {
  const b = Array.isArray(back) ? back[0] : back;
  if (!b || !b.startsWith('/payroll/') || b.startsWith('//')) return null;
  const step = /[?&]step=([a-z]+)/.exec(b)?.[1];
  return { href: b, label: b.startsWith('/payroll/runs/') ? (step ? 'Back to the step' : 'Back to the run') : 'Back' };
}
