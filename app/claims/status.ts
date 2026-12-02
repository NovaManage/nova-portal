import type { Tone } from '@/components/ui';

/* The claim statuses as words and badge tones. Kept out of ClaimForm (a client module) so the
   server-rendered claim page reads the real values: a server component importing from a
   'use client' file gets references, not the objects, and the head badge fell back to "open". */
export const CLAIM_STATUS: Record<string, string> = {
  open:          'Open',
  investigating: 'Investigating',
  denied:        'Denied',
  settled:       'Settled',
  closed:        'Closed',
};

export const STATUS_CHIP: Record<string, Tone> = {
  open: 'warn', investigating: 'info', denied: 'stop',
  settled: 'ok', closed: 'neutral',
};
