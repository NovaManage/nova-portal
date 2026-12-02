/**
 * Payroll setup is one page in sections (owner, Nov 23 2026). An old setup address lands on its
 * section, keeping the way back it was given.
 */
export function setupHref(section: string, back?: string | string[] | null): string {
  const b = Array.isArray(back) ? back[0] : back;
  const q = b && b.startsWith('/payroll/') && !b.startsWith('//') ? `?back=${encodeURIComponent(b)}` : '';
  return `/payroll/setup${q}#${section}`;
}
