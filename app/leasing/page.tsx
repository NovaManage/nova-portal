import { notFound } from 'next/navigation';
import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadInboxRuns, loadJobRuns, loadLeasingSettings, loadLeads, loadLineCalls, loadBookedShowings, loadOpenLeads, loadShowingsBetween, loadUnreadable } from '@/lib/leasing-data';
import { nyToIso } from '@/lib/leasing-sync-core';
import { todayNY } from '@/lib/dates';
import LineCalls from './LineCalls';
import { fmtWait, median, minutesBetween } from '@/lib/leasing-core';
import { leadTodo, TODO_KINDS, type TodoKey } from '@/lib/leasing-contacts-core';
import UnreadableList from './UnreadableList';
import {
  Badge, Card, CardHead, Footnote, Kpi, LinkButton, Page, PageHead, QueueRow, fmtDateTime, fmtTime, plural, TabLinks,
} from '@/components/ui';

export const dynamic = 'force-dynamic';

/**
 * Leasing today, all at once (owner, Dec 7 2026: "Make the Today page more simple that everything should be
 * visible at once, then the user can click to see more details ... When clicking to see more details it
 * should take the user to that page filtered by those items"). One row per kind of work with how many are
 * waiting (lib/leasing-contacts-core.ts leadTodo, the same rule the Leads page's To do column uses); each
 * opens Leads filtered to it, today's showings open the calendar, and the calls and emails no lead owns
 * open below. Beside it: how fast leads were answered over the last 30 days, and when each read ran.
 */
export default async function LeasingToday({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.today', 'view')) notFound();
  const sp = await searchParams;
  const now = new Date();
  const since = new Date(+now - 30 * 86_400_000).toISOString();
  const day = todayNY(now);
  const dayStart = nyToIso(day, '00:00')!;
  const [p, settings, open, recent, runs, unreadable, showings, lineCalls, jobs, today] = await Promise.all([
    myPermissions(), loadLeasingSettings(sb), loadOpenLeads(sb), loadLeads(sb, since), loadInboxRuns(sb, 1), loadUnreadable(sb),
    loadBookedShowings(sb), loadLineCalls(sb), loadJobRuns(sb, 30),
    loadShowingsBetween(sb, dayStart, new Date(Date.parse(dayStart) + 86_400_000).toISOString()),
  ]);
  const lastPhone = jobs.find((j) => j.job === 'phone') ?? null;
  const lastRm = jobs.find((j) => j.job === 'outcomes') ?? null;
  const canEdit = holds(p, 'leasing.leads.leads', 'edit');

  // What is waiting on each open lead, counted by kind, with how many of them are late.
  const booked = new Map<string, typeof showings>();
  for (const s of showings) booked.set(s.lead_id, [...(booked.get(s.lead_id) ?? []), s]);
  const tally = new Map<TodoKey, { n: number; late: number }>();
  for (const l of open) {
    const t = leadTodo(l, booked.get(l.id) ?? [], now, { targetMin: settings.first_contact_minutes, followDays: settings.follow_up_days });
    if (!t?.due) continue;
    const c = tally.get(t.key) ?? { n: 0, late: 0 };
    c.n++; if (t.late) c.late++;
    tally.set(t.key, c);
  }
  const waiting = [...tally.values()].reduce((a, c) => a + c.n, 0);
  const todays = today.filter((s) => s.status !== 'cancelled');
  const nextUp = todays.find((s) => Date.parse(s.ends_at) > +now) ?? null;

  // The last 30 days: how long the first answer took, and how many met the target.
  const answered = recent.filter((l) => l.first_contact_at && l.source === 'zillow');
  const waits = answered.map((l) => minutesBetween(l.received_at, l.first_contact_at!));
  const med = median(waits);
  const inTarget = waits.filter((m) => m <= settings.first_contact_minutes).length;
  const zillow = recent.filter((l) => l.source === 'zillow').length;
  const reached = recent.filter((l) => ['booked', 'showed', 'applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved'].includes(l.stage)).length;
  const last = runs[0] ?? null;
  const kindLine: Partial<Record<TodoKey, string>> = {
    answer: `Not contacted yet. The target is ${fmtWait(settings.first_contact_minutes)}.`,
    follow: `Contacted, no showing booked, nothing done for ${plural(settings.follow_up_days, 'day')}.`,
    apply: `They came to a showing; nothing done for ${plural(settings.follow_up_days, 'day')}. Send the application.`,
  };

  // The tab asked for, else the one with something in it (calls first).
  const sortTab: 'calls' | 'emails' = sp.show === 'emails' || sp.show === 'calls' ? sp.show : lineCalls.length || !unreadable.length ? 'calls' : 'emails';

  return (
    <Page template="dashboard">
      <PageHead title="Leasing today"
        lede={waiting ? `${plural(waiting, 'lead')} waiting on the team. Open a row to see those leads.` : 'Nothing is waiting on the team right now.'}
        actions={canEdit ? <LinkButton href="/leasing/leads?add=1" variant="primary">Add a lead</LinkButton> : null} />
      <div className="n-dash">
        <div>
          <Card aria-label="What is waiting">
            <CardHead title="What is waiting" sub="Each row opens the leads it counts, on the Leads page." />
            {TODO_KINDS.map((k) => {
              const c = tally.get(k.key) ?? { n: 0, late: 0 };
              return (
                <QueueRow key={k.key} state={!c.n ? 'done' : c.late ? 'blocked' : 'attention'} count={c.n || undefined} title={k.title}
                  line={c.n ? kindLine[k.key] ?? k.line : 'Nothing waiting.'}
                  badge={c.late ? <Badge tone="stop">{k.key === 'result' ? `${c.late} overdue` : `${c.late} late`}</Badge> : null}
                  href={c.n ? `/leasing/leads?todo=${k.key}` : undefined} go="See them" />
              );
            })}
            <QueueRow state={todays.length ? 'today' : 'done'} count={todays.length || undefined} title={todays.length ? `${plural(todays.length, 'showing')} today` : 'No showing today'}
              line={nextUp ? `Next: ${fmtTime(nextUp.starts_at)}, ${nextUp.lead_name ?? 'a renter'}${nextUp.agent_name ? ` with ${nextUp.agent_name}` : ''}.` : todays.length ? 'All of today’s are over.' : 'Book one from a lead’s page.'}
              href={todays.length ? '/leasing/calendar' : undefined} go="Open the calendar" />
            <QueueRow state={lineCalls.length || unreadable.length ? 'attention' : 'done'} count={lineCalls.length + unreadable.length || undefined} title="Calls and emails that aren’t leads yet"
              line={lineCalls.length || unreadable.length
                ? `${plural(lineCalls.length, 'call')} to the leasing line and ${plural(unreadable.length, 'email')} in the leasing inbox. Make each a lead, or set it aside.`
                : 'Nothing waiting. Every call and email was read.'}
              href={lineCalls.length || unreadable.length ? `/leasing?show=${sortTab}#to-sort` : undefined} go="Sort them" />
          </Card>
          {/* One card with a tab each, so the two lists don't run one under the other (owner, Dec 10 2026).
              Always shown, so it is plain when nothing is waiting (owner, Dec 9 2026). */}
          <Card aria-label="Calls and emails to sort" id="to-sort">
            <CardHead title="To sort: calls and emails that aren’t leads yet"
              sub={sortTab === 'calls'
                ? 'From numbers that aren’t a lead yet, each with what was said. Make a renter a lead; set aside a tenant or a wrong number.'
                : 'Still in the leasing inbox. Tenants in Rent Manager and the senders Leasing setup lists as not renters are left off. Add a renter as a lead; set aside the rest.'} />
            <TabLinks label="Calls or emails" current={`/leasing?show=${sortTab}`} items={[
              { href: '/leasing?show=calls', label: 'Calls', count: lineCalls.length },
              { href: '/leasing?show=emails', label: 'Emails', count: unreadable.length },
            ]} />
            {sortTab === 'calls'
              ? lineCalls.length ? <LineCalls bare rows={lineCalls} canEdit={canEdit} telebroadLink={settings.telebroad_link} />
                : <QueueRow state="done" title="No call waiting" line="Every call to the leasing line is on a lead or set aside." />
              : unreadable.length ? <UnreadableList bare rows={unreadable} canEdit={canEdit} canSetup={holds(p, 'leasing.settings.general', 'edit')} />
                : <QueueRow state="done" title="No email waiting" line="Every email in the leasing inbox was read." />}
          </Card>
        </div>

        <div className="n-stack">
          <Kpi label="First answer, median (Zillow, 30 days)" value={med == null ? '0 min' : fmtWait(med)}
            sub={answered.length ? `${plural(answered.length, 'lead')} answered` : 'No Zillow lead answered yet'} />
          <Kpi label={`Answered within ${fmtWait(settings.first_contact_minutes)}`}
            value={`${answered.length ? Math.round((inTarget / answered.length) * 100) : 0}%`}
            meter={answered.length ? (inTarget / answered.length) * 100 : 0} sub={`${inTarget} of ${answered.length}`} />
          <Kpi label="Leads, last 30 days" value={String(recent.length)} sub={`${zillow} from Zillow · ${recent.length - zillow} from elsewhere`} />
          <Kpi label="Reached a showing or further" value={String(reached)}
            sub={`${recent.length ? Math.round((reached / recent.length) * 100) : 0}% of the last 30 days’ leads`} />
          <Card aria-label="The reads">
            <CardHead title="The reads" level={3}
              sub={<>{!settings.mailbox ? 'The inbox isn’t set up yet.' : last ? `Inbox read ${fmtDateTime(last.started_at)}${last.status === 'failed' ? ' (it failed)' : ''}.` : 'Inbox not read yet.'}{' '}
                {lastPhone ? `Calls read ${fmtDateTime(lastPhone.started_at)}${lastPhone.status === 'failed' ? ' (it failed)' : ''}.` : 'Calls not read yet.'}{' '}
                {lastRm ? `Rent Manager read ${fmtDateTime(lastRm.started_at)}${lastRm.status === 'failed' ? ' (it failed)' : ''}.` : 'Rent Manager not read yet.'}</>} />
          </Card>
          <Footnote>The first answer counts from the Zillow email’s arrival to the first call, text, email, visit or Zillow answer logged.</Footnote>
        </div>
      </div>
    </Page>
  );
}
