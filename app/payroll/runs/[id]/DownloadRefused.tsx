'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Issue, Issues } from '@/components/ui';
import { plainError } from '@/lib/plain-error';

/**
 * A file this run offers that could not be handed over (lib/download-refused sends the person back here
 * with the reason). Said once, as a problem, until it is put away; never a page of raw JSON.
 */
export default function DownloadRefused() {
  const q = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const failed = q.get('failed');
  if (!failed) return null;
  const close = () => {
    const next = new URLSearchParams(q.toString());
    next.delete('failed');
    router.replace(`${path}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  };
  return (
    <Issues title="The file was not downloaded">
      <Issue tone="stop" what="The download did not work" item={plainError(failed.slice(0, 400))}
        fix={{ label: 'Close', onClick: close }} />
    </Issues>
  );
}
