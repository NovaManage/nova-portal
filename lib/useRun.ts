'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';

/** `field`: the error belongs to that form field; the form shows it there, so no toast is raised (ADM-01). */
export type Res = { ok: boolean; message?: string; error?: string; field?: string };

/**
 * One place for "run a server action, tell the user, refresh".
 *
 * The button pressed shows a spinner at once until the answer and the refresh
 * after it are back (components/ui/PressFeedback, for every press in the portal;
 * this used to mark the button with an attribute no style read, so nothing showed). A change that can be shown before the server confirms it
 * (a mark, a tick, an answer) is shown at once through `optimistic`, which
 * returns how to undo it: if the server refuses, it is undone and the toast
 * says why. The page then refreshes in the background, without blocking.
 */
export function useRun() {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  const run = async (fn: () => Promise<Res>, refresh = true,
    opts: { optimistic?: () => (() => void) | void } = {}): Promise<Res> => {
    const undo = opts.optimistic?.() ?? null;
    setBusy(true);
    let r: Res;
    try {
      r = await fn();
    } catch (e: any) {
      // Without this the button stays disabled forever and says nothing —
      // which is indistinguishable from the app hanging.
      r = { ok: false, error: e?.message ?? 'The action failed. Please try again.' };
    } finally {
      setBusy(false);
    }
    if (!r.ok && undo) undo();
    if (r.ok || !r.field) toast(r.ok ? (r.message ?? 'Saved.') : (r.error ?? 'Something went wrong.'), r.ok);
    // router.refresh() re-runs the server component and swaps in fresh data
    // without unmounting the page — so the open tab, scroll position and any
    // half-typed input survive the save. In a transition, so nothing waits on it.
    if (r.ok && refresh) startTransition(() => router.refresh());
    return r;
  };

  return { run, busy };
}
