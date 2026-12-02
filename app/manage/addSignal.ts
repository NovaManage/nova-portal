'use client';

import { useEffect, useRef } from 'react';

/**
 * The page head holds each list's Add button (one main action per page), while the drawer it
 * opens belongs to the list below. The head counts its presses; a list opens its Add drawer
 * when the count moves. The count it mounts with is not a press: a list remounts after a save,
 * and that must not open the drawer again.
 */
export function useAddSignal(adding: number | undefined, open: () => void) {
  const seen = useRef(adding);
  useEffect(() => {
    if (adding === seen.current) return;
    seen.current = adding;
    open();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding]);
}
