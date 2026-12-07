'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useToast } from '@/components/Toast';

type R = { ok: boolean; message?: string; error?: string };

/** Runs a Leasing server action, says how it went in a toast, and refreshes the page. Returns the answer. */
export function useAct() {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [, start] = useTransition();
  const run = async <T extends R>(fn: () => Promise<T>, o: { quiet?: boolean } = {}): Promise<T | null> => {
    setBusy(true);
    try {
      const r = await fn();
      if (r.ok) { if (r.message) toast(r.message); start(() => router.refresh()); }
      else if (!o.quiet) toast(r.error ?? 'That did not work.', false);
      return r;
    } catch (e: any) { toast(String(e?.message ?? e), false); return null; }
    finally { setBusy(false); }
  };
  return { run, busy };
}
