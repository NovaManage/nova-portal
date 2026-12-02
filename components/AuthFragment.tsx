'use client';

import { useEffect } from 'react';
import { authFragmentTarget } from '@/lib/auth-fragment';

/**
 * Catches an auth session that Supabase has left on the wrong page — the
 * sign-in page threw a working reset link's session away and then asked for the
 * password the person had come to replace. `authFragmentTarget` says why.
 *
 * Mounted for every page: wherever a session lands, it is carried to the
 * handover page, which is the one place that knows what to do with it.
 */
export default function AuthFragment() {
  useEffect(() => {
    const to = authFragmentTarget(window.location.hash, window.location.pathname);
    if (to) window.location.replace(to);
  }, []);

  return null;
}
