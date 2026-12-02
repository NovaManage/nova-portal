'use client';

import { useEffect } from 'react';
import { useRmRead, lastRead } from '@/components/collections/useRmRead';
import { refreshNow } from '@/lib/collections-actions';

/**
 * Opening Today reads every open case from Rent Manager again when the figures are over 15
 * minutes old (owner, Nov 2026: balances as near live as can be, not only the morning's read).
 * Only for someone who may edit cases; it says that it is reading, and when it read.
 */
export default function TodayRefresh({ readAt, canEdit }: { readAt: string | null; canEdit: boolean }) {
  const reader = useRmRead(() => refreshNow());
  useEffect(() => {
    const age = readAt ? Date.now() - Date.parse(readAt) : Infinity;
    if (canEdit && age > 15 * 60_000) reader.read();
    // Once per visit, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return reader.alert ?? <p className="n-sub">{lastRead(reader.readAt ?? readAt, 'Balances read from Rent Manager')}.</p>;
}
