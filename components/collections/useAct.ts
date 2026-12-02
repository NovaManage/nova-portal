'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useToast } from '@/components/Toast';

type R = { ok: boolean; message?: string; error?: string };

/** Runs a server action, says how it went, and refreshes the page. */
export function useAct() {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [, start] = useTransition();
  const run = async (fn: () => Promise<R>) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r.ok) { if (r.message) toast(r.message); start(() => router.refresh()); }
      else toast(r.error ?? 'That did not work.', false);
      return r.ok;
    } catch (e: any) { toast(String(e?.message ?? e), false); return false; }
    finally { setBusy(false); }
  };
  return { run, busy };
}
