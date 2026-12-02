'use client';

import { useCan } from '@/components/Session';
import { schedulerHealth, type SchedulerLook } from '@/lib/scheduler-health';
import { Alert } from '@/components/ui';

/**
 * "The scheduler’s calls have been refused since Thu 5:15 PM." Grey while they
 * are getting through, an amber alert when they are not: four days of refused calls once
 * went by with nothing on any page to show it, and this is the page that would
 * have been looked at. What to do about it is for an admin only.
 */
export default function SchedulerLine({ look }: { look: SchedulerLook | null }) {
  // The fix and the diagnostics link are for whoever may test the Fingercheck connection.
  const canDiagnose = useCan('payroll.fingercheck_diagnostics', 'allow');
  if (!look) return null;
  const h = schedulerHealth(look);
  if (!h.bad) return <span className="n-sub">{h.label}.</span>;
  return (
    <Alert tone="warn" title={`${h.label}.`}
      action={canDiagnose ? { href: '/payroll/setup#diagnostics', label: 'The scheduler’s calls' } : undefined}>
      {h.warning}{canDiagnose && h.fix ? ` ${h.fix}` : ''}
    </Alert>
  );
}
