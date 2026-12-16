'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, fmtDateTime, fmtTime } from '@/components/ui';

type R = { ok: boolean; message?: string; error?: string };

/**
 * Reading Rent Manager (or Telebroad, or any outside system) on demand. The owner asked
 * that every such button say whether it worked and when the data was last read, so the
 * hook keeps what happened and draws it as a message in the page: reading, read at a
 * time (with what came back), or not read and why.
 */
export function useRmRead(fn: () => Promise<R>, what = 'Rent Manager') {
  const router = useRouter();
  const [s, setS] = useState<{ state: 'idle' | 'reading' | 'done' | 'error'; at?: string; msg?: string }>({ state: 'idle' });
  /** quiet: a read nobody asked for (opening a case) says nothing unless it fails; the page just updates. */
  const read = async (opt?: unknown) => {
    // Buttons pass their click event here, so only a literal true means quiet.
    const quiet = opt === true;
    setS({ state: quiet ? 'idle' : 'reading' });
    try {
      const r = await fn();
      setS(r.ok ? (quiet ? { state: 'idle', at: new Date().toISOString() } : { state: 'done', at: new Date().toISOString(), msg: r.message }) : { state: 'error', msg: r.error ?? 'It did not answer.' });
      if (r.ok) router.refresh();
    } catch (e: any) { setS({ state: 'error', msg: String(e?.message ?? e) }); }
  };
  const close = { label: 'Dismiss', onClick: () => setS({ state: 'idle', at: s.at }) };
  const alert = s.state === 'idle' ? null
    : s.state === 'reading' ? <Alert tone="info" role="status" title={`Reading ${what}…`}>This takes a moment. Nothing is changed there.</Alert>
    : s.state === 'done' ? <Alert tone="ok" role="status" title={`Read from ${what} at ${fmtTime(s.at)}.`} action={close}>{s.msg ?? 'Everything on this page is up to date.'}</Alert>
    : <Alert tone="stop" title={`${what} was not read.`} action={close}>{s.msg} Nothing on this page changed; try again in a minute.</Alert>;
  return { read, reading: s.state === 'reading', alert, readAt: s.state === 'done' ? s.at : undefined };
}

/** "Last read Nov 16, 6:20 AM", or "Not read yet". */
export function lastRead(iso: string | null | undefined, verb = 'Last read') {
  return iso ? `${verb} ${fmtDateTime(iso)}` : 'Not read yet';
}
