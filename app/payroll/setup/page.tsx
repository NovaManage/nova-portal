import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusalAny } from '@/lib/permissions/server';
import { backTo } from '@/components/payroll/backTo';
import { Badge, Card, CardBody, CardHead, Empty, PageSection, QueueRow, ServerTable, SetupPage, fmtDateTime, type SectionGroup, type ServerRow } from '@/components/ui';
import { callResult } from '@/lib/scheduler-health';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import EmployeesView from './employees/EmployeesView';
import CtSavingsView from './myctsavings/CtSavingsView';
import MatchPanel from './myctsavings/MatchPanel';
import RentManagerView from './rent-manager/RentManagerView';
import FingercheckProbe from './FingercheckProbe';
import RemindersPanel, { type Reminder } from './RemindersPanel';
import AgentWho from '@/components/payroll/AgentWho';
import CodesSections from './CodesSections';
import { CODE_SECTIONS, codeCounts } from './code-sections';
import { loadAgent, loadCodes, loadCtSavings, loadDiagnostics, loadEmployees, loadReady, loadReminders, loadRentManager } from './load';

export const dynamic = 'force-dynamic';
// The Fingercheck connection test, at the foot, makes fourteen calls in a row.
export const maxDuration = 300;

/**
 * Payroll setup, on one page (owner, Nov 23 2026: "one long running page with sections on the side
 * to jump to … it is so confusing to know where each setting is"). What used to be six pages and
 * eight tabs is one page in sections, in the order a payroll needs them: is everything ready, who
 * gets what, the reminders, the employees, then the standing data, then the connections. Each
 * section reads with its own permission check (./load) and is left out for someone who may not see
 * it. The old addresses (/payroll/setup/employees, /codes?tab=rates, …) land on their section.
 */
export default async function PayrollSetup({ searchParams }: { searchParams: Promise<{ back?: string }> }) {
  const back = backTo((await searchParams).back);
  const sb = await supabaseServer();
  // Setup or Employees opens the page; each section checks its own part below.
  if (await refusalAny(sb, [['payroll.setup', 'view'], ['payroll.people', 'view']])) notFound();

  const [p, ready, emp, cts, rem, codes, rm, diag, agent] = await Promise.all([
    myPermissions(), loadReady(sb), loadEmployees(sb), loadCtSavings(sb), loadReminders(sb), loadCodes(sb), loadRentManager(sb), loadDiagnostics(sb), loadAgent(sb),
  ]);
  const counts = codes ? codeCounts(codes) : {};
  /* The property filter every module shares, on the property lists below (owner, Dec 16 2026). Only for
     showing: Payroll's own setup, its SBM trades and departments included, stays keyed by short name. */
  const foundation = codes ? await loadPropertyFoundation(sb) : null;
  const groups: SectionGroup[] = [
    { title: 'Before each payroll', items: [
      ...(ready ? [{ id: 'ready', label: 'Ready for the next payroll?', count: `${ready.filter((r) => r.ok).length}/${ready.length}` }] : []),
      ...(emp ? [{ id: 'notices', label: 'Email addresses' }] : []),
      ...(rem ? [{ id: 'reminders', label: 'Reminders on pay runs', count: rem.reminders.filter((r: any) => r.active).length }] : []),
      ...(agent ? [{ id: 'commission-agent', label: 'Agent paid by check' }] : []),
    ] },
    { title: 'Employees', items: [
      ...(emp ? [{ id: 'employees', label: 'Employee defaults', count: emp.people.length }] : []),
      ...(cts ? [{ id: 'myctsavings', label: 'MyCTSavings' }] : []),
    ] },
    { title: 'Properties and billing', items: codes ? CODE_SECTIONS.filter((c) => !['rates', 'calendar'].includes(c.id)).map((c) => ({ id: c.id, label: c.label, count: counts[c.id] })) : [] },
    { title: 'Pay', items: codes ? CODE_SECTIONS.filter((c) => ['rates', 'calendar'].includes(c.id)).map((c) => ({ id: c.id, label: c.label, count: counts[c.id] })) : [] },
    { title: 'Connections', items: [
      ...(rm ? [{ id: 'rent-manager', label: 'Posting to Rent Manager' }] : []),
      ...(diag ? [{ id: 'diagnostics', label: 'Fingercheck and the scheduler' }] : []),
    ] },
  ];

  // Someone who may change nothing here sees one line saying so (each section's own permission, as its panel checks).
  const canEditAny = ['payroll.setup', 'payroll.setup.emails', 'payroll.people.settings', 'payroll.people.ctsavings'].some((k) => holds(p, k, 'edit'))
    || holds(p, 'payroll.map_rm', 'allow');

  return (
    <SetupPage module="Payroll" href="/payroll" groups={groups} canEditAny={canEditAny} back={back ?? undefined}
      lede="Everything a pay run reads, on one page: who gets what, the reminders, each employee’s defaults, the properties and rates, and the connections.">
        {ready && (
          <PageSection id="ready" title="Ready for the next payroll?" sub="Check this list before payroll day."
            actions={<Badge tone={ready.every((r) => r.ok) ? 'ok' : 'warn'}>{ready.filter((r) => r.ok).length} of {ready.length} ready</Badge>}>
            <Card clip>
              {ready.map((r) => (
                <QueueRow key={r.key} state={r.ok ? 'done' : 'attention'} title={r.title} line={r.detail} href={r.href} go={r.ok ? 'See it' : 'Fix it'} />
              ))}
            </Card>
          </PageSection>
        )}
        {emp && (
          <PageSection id="notices" title="Email addresses"
            sub="Who the time-card review and the approval link go to, and who the portal tells what happened on a run.">
            <EmployeesView {...emp} part="contacts" />
          </PageSection>
        )}
        {rem && (
          <PageSection id="reminders" title="Reminders on pay runs"
            sub="Things to do that nothing in Fingercheck brings up by itself, ticked off on the run: on every run of a kind, or only the runs chosen.">
            <RemindersPanel reminders={rem.reminders as Reminder[]} periods={rem.periods} wireOn={rem.wireOn} />
          </PageSection>
        )}
        {agent && (
          <PageSection id="commission-agent" title="Agent paid by check"
            sub="The commission agent who is not on payroll: their vendor in Rent Manager, and what one move-in pays. Step 6 of each commission run checks their list and lays out their check.">
            <Card><CardBody><AgentWho {...agent} /></CardBody></Card>
          </PageSection>
        )}
        {emp && (
          <PageSection id="employees" title="Employee defaults"
            sub="What the portal assumes for each person on every payroll: the position to bill them as, gas, the early/late check and MyCTSavings. The reviewer confirms these each run.">
            <EmployeesView {...emp} part="people" />
          </PageSection>
        )}
        {cts && (
          <PageSection id="myctsavings" title="MyCTSavings"
            sub="Who is enrolled, who opted out, at what rate and from when. The roster updates from the export uploaded on each run (Step 4); history is kept.">
            <MatchPanel data={cts.matches} />
            <CtSavingsView people={cts.people} code={cts.code} roster={cts.roster} />
          </PageSection>
        )}
        {codes && <CodesSections {...codes} foundation={foundation} />}
        {rm && (
          <PageSection id="rent-manager" title="Posting to Rent Manager"
            sub="A read-only pass over each Rent Manager location, and the IDs a run posts with there. Every location is its own database: nothing is carried from one to another.">
            <RentManagerView {...rm} />
          </PageSection>
        )}
        {diag && (
          <PageSection id="diagnostics" title="Fingercheck and the scheduler" sub="For an admin checking the connections. Nothing here is part of a pay run, and every call only reads.">
            <FingercheckProbe last={[]} connected={diag.connected} />
            <Card>
              <CardHead title="The scheduler’s last calls"
                sub="What the database scheduler asked the portal for, and what came back." />
              {!diag.calls.length ? (
                <Empty title="Nothing recorded yet">The watcher calls every two minutes, so the first rows show up a few minutes after a release.</Empty>
              ) : (
                <ServerTable compact stickyKey="payroll.scheduler-calls" caption="The scheduler’s last calls"
                  columns={[{ key: 'called_at', label: 'Called', kind: 'date', show: 'called_s' }, { key: 'path', label: 'For' }, { key: 'answer', label: 'Answer' }]}
                  rows={diag.calls.map((c: any): ServerRow => ({ id: `${c.path}-${c.called_at}`, called_at: c.called_at,
                    called_s: fmtDateTime(c.called_at), path: c.path, answer: callResult(c) }))} />
              )}
            </Card>
          </PageSection>
        )}
    </SetupPage>
  );
}
