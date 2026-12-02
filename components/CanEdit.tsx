'use client';

import { useCan } from '@/components/Session';

/** Renders its children only for someone who can change the given area (writes would succeed). */
export default function CanEdit({ area, children }: { area: string; children: React.ReactNode }) {
  return useCan(area, 'edit') ? <>{children}</> : null;
}
