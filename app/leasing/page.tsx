import { notFound } from 'next/navigation';
import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadInboxRuns, loadJobRuns, loadLeasingSettings, loadLeads, loadLineCalls, loadOpenLeads, loadShowingsBetween, loadUnreadable, type LeadRow } from '@/lib/leasing-data';
import { nyToIso } from '@/lib/leasing-sync-core';
import { todayNY } from '@/lib/dates';
import { ShowingActions, ShowingLine } from '@/components/leasing/Showings';
import LineCalls from './LineCalls';
import { fmtPhone, fmtWait, median, minutesBetween, queue, SOURCE_LABEL, STAGE_LABEL } from '@/lib/leasing-core';
import UnreadableList from './UnreadableList';
import {
  Badge, Card, CardBody, CardFoot, CardHead, Empty, Footnote, Kpi, LinkButton, Page, PageHead, QueueRow, fmtDateTime, plural,
} from '@/components/ui';

export const dynamic = 'force-dynamic';

/**
 * Leasing today: who needs an answer now. New leads not contacted yet (oldest first, late past the
 * answer target in Leasing setup), renters who wrote again in Zillow with no answer yet, and leads
 * contacted with nothing done for a few days. Beside them: how fast leads were answered over the
 * last 30 days, and when the inbox was last read.
 */
export default async function LeasingToday() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.today', 'view')) notFound();
  const now = new Date();
  const since = new Date(+now - 30 * 86_400_000).toISOString();
  const day = todayNY(now);
  const [p, settings, open, recent, runs, unreadable, todays, lineCalls, jobs] = await Promise.all([
    myPermissions(), loadLeasingSettings(sb), loadOpenLeads(sb), loadLeads(sb, since), loadInboxRuns(sb, 1), loadUnreadable(sb),
    loadShowingsBetween(sb, nyToIso(day, '00:00')!, new Date(Date.parse(nyToIso(day, '00:00')!) + 86_400_000).toISOString()),
    loadLineCalls(sb), loadJobRuns(sb, 30),
  ]);
  const lastPhone = jobs.find((j) => j.job === 'phone') ?? null;
  const lastRm = jobs.find((j) => j.job === 'outcomes') ?? null;
  const showingsToday = todays.filter((s) => s.status !== 'cancelled');
  const canEdit = holds(p, 'leasing.leads.leads', 'edit');
  const q = queue(open, now, { targetMin: settings.first_contact_minutes, followDays: settings.follow_up_days });
  const SHOW = 12;

  // The last 30 days: how long the first answer took, and how many met the target.
  const answered = recent.filter((l) => l.first_contact_at && l.source === 'zillow');
  const waits = answered.map((l) => minutesBetween(l.received_at, l.first_contact_at!));
  const med = median(waits);
  const inTarget = waits.filter((m) => m <= settings.first_contact_minutes).length;
  const zillow = recent.filter((l) => l.source === 'zillow').length;
  const showings = recent.filter((l) => ['booked', 'showed', 'applied', 'approved', 'moved'].includes(l.stage)).length;
  const last = runs[0] ?? null;

  const who = (l: LeadRow) => l.name ?? (l.phone ? fmtPhone(l.phone) : l.email) ?? 'No name given';
  const where = (l: LeadRow) => [l.property_name ?? l.listing_name ?? 'No property yet', l.agent_name ?? 'No agent', SOURCE_LABEL[l.source]];

  return (
    <Page template="dashboard">
      <PageHead title="Leasing today"
        lede={`A new lead should hear from us within ${fmtWait(settings.first_contact_minutes)}. Here: who is waiting, oldest first.`}
        actions={canEdit ? <LinkButton href="/leasing/leads?add=1" variant="primary">Add a lead</LinkButton> : null} />
      <div className="n-dash">
        <div>
          <Card aria-label="New leads">
            <CardHead title={q.fresh.length ? `${plural(q.fresh.length, 'new lead')} to answer` : 'No new lead is waiting'}
              sub={q.fresh.length ? `Not contacted yet. ${q.fresh.filter((x) => x.late).length} past the ${fmtWait(settings.first_contact_minutes)} target.` : 'Every lead has been answered.'} />
            {q.fresh.length === 0
              ? <Empty ok title="Nobody is waiting for a first answer">New Zillow inquiries show here as they arrive, and leads added by hand that weren’t spoken to yet.</Empty>
              : q.fresh.slice(0, SHOW).map(({ lead: l, minutes, late }) => (
                <QueueRow key={l.id} state={late ? 'blocked' : 'attention'} title={who(l)}
                  line={l.message ? l.message.slice(0, 140) + (l.message.length > 140 ? '…' : '') : 'Call, text or answer in Zillow, then log it.'}
                  where={where(l)}
                  badge={<Badge tone={late ? 'stop' : 'warn'}>Waiting {fmtWait(minutes)}</Badge>}
                  href={`/leasing/leads/${l.id}`} go="Open" />
              ))}
            {q.fresh.length > SHOW && <CardFoot><span className="n-sub">{q.fresh.length - SHOW} more not shown here.</span>
              <Link href="/leasing/leads?stage=new" className="n-link arrow">See every new lead</Link></CardFoot>}
          </Card>

          <Card aria-label="Showings today">
            <CardHead title={showingsToday.length ? `${plural(showingsToday.length, 'showing')} today` : 'No showing today'}
              sub={showingsToday.length ? 'On the leasing calendar, each agent invited. Say how each went once it is over.' : 'Book one from a lead’s page.'} />
            {showingsToday.length > 0 && <CardBody><ul className="n-list">{showingsToday.map((s) => (
              <li key={s.id}>
                <div><ShowingLine s={s} withLead /><Link className="n-link arrow" href={`/leasing/leads/${s.lead_id}`}>Open the lead</Link></div>
                <ShowingActions s={s} canEdit={canEdit} />
              </li>))}
            </ul></CardBody>}
          </Card>

          {lineCalls.length > 0 && <LineCalls rows={lineCalls} canEdit={canEdit} />}

          {q.waiting.length > 0 && <Card aria-label="Wrote again">
            <CardHead title={`${plural(q.waiting.length, 'renter')} wrote or called again`} sub="A new Zillow message, or a missed call, on a lead already being worked. Answer it; a call back or “Mark answered” clears it." />
            {q.waiting.slice(0, SHOW).map((l) => (
              <QueueRow key={l.id} state="attention" title={who(l)} line={`${STAGE_LABEL[l.stage]}. Waiting since ${fmtDateTime(l.waiting_since)}.`}
                where={where(l)} badge={<Badge tone="warn">Waiting {fmtWait(minutesBetween(l.waiting_since!, now))}</Badge>}
                href={`/leasing/leads/${l.id}`} go="Open" />
            ))}
          </Card>}

          <Card aria-label="Follow up">
            <CardHead title={q.follow.length ? `${plural(q.follow.length, 'lead')} to follow up` : 'No lead needs a follow-up'}
              sub={`Contacted, no showing booked, and nothing done for ${plural(settings.follow_up_days, 'day')}.`} />
            {q.follow.length === 0
              ? <Empty ok title="Every contacted lead is moving">Nobody has gone quiet without a showing.</Empty>
              : q.follow.slice(0, SHOW).map((l) => (
                <QueueRow key={l.id} state="todo" title={who(l)} line="Try again, book a showing, or mark it lost with the reason."
                  where={where(l)} badge={<Badge>Last touched {fmtWait(minutesBetween(l.last_activity_at, now))} ago</Badge>}
                  href={`/leasing/leads/${l.id}`} go="Open" />
              ))}
            {q.follow.length > SHOW && <CardFoot><span className="n-sub">{q.follow.length - SHOW} more not shown here.</span>
              <Link href="/leasing/leads?stage=contacted" className="n-link arrow">See contacted leads</Link></CardFoot>}
          </Card>

          {unreadable.length > 0 && <UnreadableList rows={unreadable} canEdit={canEdit} />}
        </div>

        <div className="n-stack">
          <Kpi label="First answer, median (Zillow, 30 days)" value={med == null ? '0 min' : fmtWait(med)}
            sub={answered.length ? `${plural(answered.length, 'lead')} answered` : 'No Zillow lead answered yet'} />
          <Kpi label={`Answered within ${fmtWait(settings.first_contact_minutes)}`}
            value={`${answered.length ? Math.round((inTarget / answered.length) * 100) : 0}%`}
            meter={answered.length ? (inTarget / answered.length) * 100 : 0} sub={`${inTarget} of ${answered.length}`} />
          <Kpi label="Leads, last 30 days" value={String(recent.length)} sub={`${zillow} from Zillow · ${recent.length - zillow} added by hand`} />
          <Kpi label="Reached a showing or further" value={String(showings)}
            sub={`${recent.length ? Math.round((showings / recent.length) * 100) : 0}% of the last 30 days’ leads`} />
          <Card aria-label="The leasing inbox">
            <CardHead title="The leasing inbox" level={3}
              sub={!settings.mailbox ? 'Not set up: add the inbox in Leasing setup.'
                : last ? <>Last read {fmtDateTime(last.started_at)}{last.status === 'failed' ? ' · it failed' : ''}</> : 'Not read yet.'}
              actions={<LinkButton href="/leasing/setup" size="sm">Setup</LinkButton>} />
          </Card>
          <Card aria-label="Calls and Rent Manager">
            <CardHead title="Calls and Rent Manager" level={3}
              sub={<>{lastPhone ? `Telebroad’s calls read ${fmtDateTime(lastPhone.started_at)}${lastPhone.status === 'failed' ? ' (it failed)' : ''}` : 'Telebroad’s calls not read yet'}.{' '}
                {lastRm ? `Rent Manager’s prospects read ${fmtDateTime(lastRm.started_at)}${lastRm.status === 'failed' ? ' (it failed)' : ''}.` : 'Rent Manager’s prospects not read yet.'}</>} />
          </Card>
          <Footnote>The first answer counts from the Zillow email’s arrival to the first call, text, email, visit or Zillow answer logged.</Footnote>
        </div>
      </div>
    </Page>
  );
}
