/**
 * Server timings, for finding what makes a page slow. Off unless the
 * environment sets PAYROLL_PERF=1; then each stage writes "[perf] label 123ms"
 * to the function log. Labels and durations only: no data.
 */
const on = () => process.env.PAYROLL_PERF === '1';

export async function timed<T>(label: string, p: PromiseLike<T> | (() => PromiseLike<T>)): Promise<T> {
  const t = Date.now();
  try {
    return await (typeof p === 'function' ? p() : p);
  } finally {
    if (on()) console.log(`[perf] ${label} ${Date.now() - t}ms`);
  }
}

export function timedSync<T>(label: string, f: () => T): T {
  const t = Date.now();
  try { return f(); } finally { if (on()) console.log(`[perf] ${label} ${Date.now() - t}ms`); }
}

/** A mark from a start time, for stages that are not one awaited call. */
export function perfMark(label: string, since: number) {
  if (on()) console.log(`[perf] ${label} ${Date.now() - since}ms`);
}
