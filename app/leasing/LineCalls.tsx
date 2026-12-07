'use client';

import { useRouter } from 'next/navigation';
import { leadFromCall, setCallAside } from '@/lib/leasing-showing-actions';
import { useAct } from '@/components/leasing/useAct';
import type { LineCall } from '@/lib/leasing-data';
import { fmtPhone } from '@/lib/leasing-core';
import { Button, Card, CardFoot, CardHead, QueueRow, fmtDateTime, plural } from '@/components/ui';

/**
 * Calls through the leasing line (a Telebroad leasing queue) from numbers that are no lead yet: a renter
 * who called instead of writing. Make one a lead (its calls go on the timeline) or set it aside (a
 * tenant, a vendor, a wrong number).
 */
export default function LineCalls({ rows, canEdit }: { rows: LineCall[]; canEdit: boolean }) {
  const { run, busy } = useAct();
  const router = useRouter();
  const SHOW = 12;
  return (
    <Card aria-label="Calls to the leasing line">
      <CardHead title={`${plural(rows.length, 'number')} called the leasing line`}
        sub="From numbers that aren’t a lead yet. Make a renter a lead, or set aside a tenant or a wrong number." />
      {rows.slice(0, SHOW).map((c) => {
        const missed = c.status !== 'answered' || c.talk_sec < 10;
        return (
          <QueueRow key={c.id} state={missed ? 'attention' : 'todo'} title={fmtPhone(c.outside_number)}
            line={missed ? 'Not answered: call them back.' : `Answered${c.agent_name ? ` by ${c.agent_name}` : ''}, ${Math.max(1, Math.round(c.talk_sec / 60))} min.`}
            where={[`Last called ${fmtDateTime(c.at)}`, c.calls > 1 ? `${c.calls} calls` : '1 call']}
            badge={canEdit ? <span className="n-row">
              <Button size="sm" busy={busy} onClick={() => run(() => leadFromCall(c.id, {})).then((r) => { if (r?.ok && r.id) router.push(`/leasing/leads/${r.id}`); })}>Make a lead</Button>
              <Button size="sm" variant="ghost" busy={busy} onClick={() => run(() => setCallAside(c.id))}>Set aside</Button>
            </span> : null} />
        );
      })}
      {rows.length > SHOW && <CardFoot><span className="n-sub">{rows.length - SHOW} more numbers not shown.</span></CardFoot>}
    </Card>
  );
}
