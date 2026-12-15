'use client';

import { useRouter } from 'next/navigation';
import { leadFromCall, setCallAside } from '@/lib/leasing-showing-actions';
import { useRun } from '@/lib/useRun';
import type { LineCall } from '@/lib/leasing-data';
import { fmtPhone } from '@/lib/leasing-core';
import { Button, Card, CardHead, Disclosure, QueueRow, fmtDateTime, plural } from '@/components/ui';

/**
 * Calls through the leasing line (a Telebroad leasing queue) from numbers that are no lead yet: a renter
 * who called instead of writing. Make one a lead (its calls go on the timeline) or set it aside (a
 * tenant, a vendor, a wrong number). Every one is listed, with Telebroad's summary of what was said and
 * the call in Telebroad (owner, Dec 8 2026).
 */
/** `bare`: the rows alone, for a card that holds them under a tab (Today's "To sort" card). */
export default function LineCalls({ rows, canEdit, telebroadLink, bare }: { rows: LineCall[]; canEdit: boolean; telebroadLink: string | null; bare?: boolean }) {
  const { run, busy } = useRun();
  const router = useRouter();
  const open = (c: LineCall) => (c.tb_call_id && telebroadLink
    ? <a className="n-link arrow" href={telebroadLink.replace(/\{id\}/g, encodeURIComponent(c.tb_call_id)).replace(/\{phone\}/g, encodeURIComponent(c.outside_number))}
      target="_blank" rel="noreferrer">Open in Telebroad</a>
    : c.tb_call_id ? `Telebroad call ${c.tb_call_id}` : null);
  const list = rows.map((c) => {
        const missed = c.status !== 'answered' || c.talk_sec < 10;
        const said = c.summary ? <span className="n-stack tight">
            <span>{c.summary}</span>
            {/* The points repeat the summary at length: folded, so a list of calls stays short (owner, Dec 8 2026). */}
            {c.bullets.length > 0 && <Disclosure summary="The call point by point"><ul className="n-bullets">{c.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul></Disclosure>}
          </span>
          : <span className="n-sub">{missed ? 'Nobody spoke on it.' : c.pending ? 'Telebroad’s summary of the call isn’t in yet.' : 'Telebroad has no summary of this call.'}</span>;
        return (
          <QueueRow key={c.id} state={missed ? 'attention' : 'todo'} title={fmtPhone(c.outside_number)}
            line={<span className="n-stack tight">
              <span>{missed ? 'Not answered: call them back.' : `Answered${c.agent_name ? ` by ${c.agent_name}` : ''}, ${Math.max(1, Math.round(c.talk_sec / 60))} min.`}</span>
              {said}
            </span>}
            where={[`Last called ${fmtDateTime(c.at)}`, c.calls > 1 ? `${c.calls} calls` : '1 call', open(c)]}
            badge={canEdit ? <span className="n-row">
              <Button size="sm" busy={busy} onClick={() => run(() => leadFromCall(c.id, {})).then((r: Awaited<ReturnType<typeof leadFromCall>>) => { if (r.ok && r.id) router.push(`/leasing/leads/${r.id}`); })}>Make a lead</Button>
              <Button size="sm" variant="ghost" busy={busy} onClick={() => run(() => setCallAside(c.id))}>Set aside</Button>
            </span> : null} />
        );
      });
  if (bare) return <>{list}</>;
  return (
    <Card aria-label="Calls to the leasing line">
      <CardHead title={`${plural(rows.length, 'number')} called the leasing line`}
        sub="From numbers that aren’t a lead yet. Make a renter a lead, or set aside a tenant or a wrong number." />
      {list}
    </Card>
  );
}
