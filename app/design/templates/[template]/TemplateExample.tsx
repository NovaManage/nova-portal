'use client';

/**
 * One page template drawn full-size with invented figures, so it can be seen (and checked by
 * npm run check:layout) at every width from a phone to an ultrawide. Nothing here is real data.
 */
import { useState } from 'react';
import {
  Attention, Badge, Button, Card, CardBody, CardHead, DataTable, Detail, DL, Field, Figures, Footnote, Kpi, Page,
  PageHead, QueueRow, Icon, RegList, StepFoot, StepList, Tabs, Timeline, Toolbar, Band, Money, type Column, type PageTemplate,
  SetupPage, SetupCard, PageSection, Switch, orNotSet,
} from '@/components/ui';

type Row = { id: string; tenant: string; property: string; unit: string; owed: number; days: number; stage: string };
const PROPS = ['Riverside Commons', 'Elm Ridge', 'Carriage-Regency', 'Willard Square', 'Maple Court'];
const STAGES = ['Notice sent', 'Waiting on payment', 'Filed in court', 'Payment plan'];
const ROWS: Row[] = Array.from({ length: 24 }, (_, i) => ({
  id: String(i + 1), tenant: ['A. Rivera', 'J. Okafor', 'M. Chen', 'L. Duarte', 'R. Patel', 'S. Novak'][i % 6] + ` ${i + 1}`,
  property: PROPS[i % 5], unit: `${100 + i * 3}`, owed: Math.round((420 + i * 173.37) * 100) / 100, days: 3 + ((i * 7) % 40), stage: STAGES[i % 4],
}));
const COLS: Column<Row>[] = [
  { key: 'tenant', label: 'Tenant' },
  { key: 'property', label: 'Property' },
  { key: 'unit', label: 'Unit' },
  { key: 'stage', label: 'Stage', render: (r) => <Badge tone={r.stage === 'Filed in court' ? 'stop' : r.stage === 'Payment plan' ? 'info' : 'warn'}>{r.stage}</Badge> },
  { key: 'days', label: 'Days open', kind: 'num' },
  { key: 'owed', label: 'Owed', kind: 'money', total: 'sum' },
];
const FIGS = [
  { label: 'Open cases', value: '24' }, { label: 'Owed', value: <Money value={52219.48} /> },
  { label: 'Past due', value: '7', tone: 'warn' as const }, { label: 'In court', value: '6' }, { label: 'Paid this month', value: <Money value={18440.12} /> },
];

function Table() {
  return (
    <Card clip>
      <CardHead title="Open cases" sub="Every tenant with a notice to quit" />
      <Toolbar><div className="n-search"><Icon name="search" /><input className="n-input" aria-label="Find a tenant" placeholder="Find a tenant" /></div></Toolbar>
      <DataTable columns={COLS} rows={ROWS} rowKey={(r) => r.id} caption="Open cases" totalsLabel={(r) => `Total, ${r.length} cases`} />
    </Card>
  );
}

function Record() {
  const [tab, setTab] = useState('about');
  return (
    <Detail
      main={<>
        <Figures items={[{ label: 'Owed', value: <Money value={3376.99} /> }, { label: 'Days open', value: '41' }, { label: 'Last payment', value: 'Oct 2', word: true }]} />
        <Card>
          <CardBody><Tabs label="About this case" idPrefix="tpl" value={tab} onChange={setTab}
            items={[{ key: 'about', label: 'About' }, { key: 'calls', label: 'Calls' }, { key: 'history', label: 'History' }]} /></CardBody>
          <CardBody>
            <DL items={[{ label: 'Property', value: 'Riverside Commons' }, { label: 'Unit', value: '214' }, { label: 'Rent', value: <Money value={1450} />, mono: true },
              { label: 'Notice sent', value: 'Oct 6, 2026' }, { label: 'Property manager', value: 'From Rent Manager' }, { label: 'Stage', value: 'Waiting on payment' }]} />
          </CardBody>
        </Card>
        <Card><CardHead title="History" /><CardBody>
          <Timeline items={[{ when: 'Nov 12', what: 'Called; promised to pay Nov 20', who: 'Collections' }, { when: 'Oct 6', what: 'Notice to quit sent', who: 'Collections' }]} />
        </CardBody></Card>
      </>}
      side={<>
        <Attention items={[{ title: 'Promise to pay is due Nov 20', line: 'Check the ledger that morning.', tone: 'warn' }]} />
        <Card><CardHead title="Actions" /><div className="n-actions-list">
          <Button variant="primary" block>Record a payment plan</Button><Button block>Log a call</Button><Button block>Send to the attorney</Button>
        </div></Card>
      </>}
    />
  );
}

const HEAD: Record<PageTemplate, { title: string; lede: string | string[]; short?: string }> = {
  // On a phone the short lede stands in for the long one, so the table starts in the first screen.
  list: { title: '24 open cases', lede: 'A register across the full width: figures, filters and the table.', short: 'Figures, filters, then the table.' },
  // A record's head: who and where on one line, what it is about on the next (each its own line).
  detail: { title: 'A. Rivera\u00a0· Unit 214', lede: ['Maple Court 214\u00a0· Pat Example\u00a0· NTQ', 'One record: the record on the left, what needs attention and the actions beside it.'] },
  beside: { title: 'A. Rivera\u00a0· Unit 214', lede: 'A record with its register beside it. Below 1600px the register folds to a bar.' },
  dashboard: { title: 'Collections today', lede: 'The work first, the key figures beside it.' },
  flow: { title: 'November pay run', lede: 'Step 6 of 12\u00a0· process by Nov 21' },
  form: { title: 'Collections setup', lede: 'Settings at reading width; on a wide screen the cards sit side by side.' },
  reading: { title: 'How the monthly review works', lede: 'Long text keeps its measure.' },
};


/**
 * A Setup page (components/ui/Setup.tsx): the sections on the left, a card per subject read as words until
 * its Edit is pressed, one card at a time, Cancel and Save on the card. The last card shows what someone
 * with View only on its part sees. Saving here changes nothing: it only shows the toast.
 */
function SetupExample() {
  const saved = { days: '14', from: 'collections@example.com', weekly: true };
  const [v, setV] = useState(saved);
  const [kept, setKept] = useState(saved);
  const dirty = JSON.stringify(v) !== JSON.stringify(kept);
  const save = async () => { setKept(v); return { ok: true, message: 'Saved. (An example: nothing was sent.)' }; };
  return (
    <SetupPage module="Design system" href="/design" title="Collections setup" lede="The days, the people and the rules collections runs on."
      groups={[{ title: 'How it runs', items: [{ id: 'tpl-timeline', label: 'Timeline' }, { id: 'tpl-email', label: 'Emails' }] },
        { title: 'Who', items: [{ id: 'tpl-people', label: 'People' }] }]}>
      <PageSection id="tpl-timeline" title="Timeline" sub="How long each step waits.">
        <SetupCard id="tpl-days" title="The notice" sub="Days a tenant has after the notice before the case moves on." canEdit
          dirty={dirty} onSave={save} onCancel={() => setV(kept)}
          view={<DL items={[{ label: 'Days after the notice', value: `${kept.days} days` }]} />}>
          <div className="n-form-grid">
            <Field label="Days after the notice" htmlFor="tpl-f-days" hint="Counted in business days.">
              <span className="n-affix"><input id="tpl-f-days" className="n-input" inputMode="numeric" value={v.days} onChange={(e) => setV({ ...v, days: e.target.value })} /><span>days</span></span>
            </Field>
          </div>
        </SetupCard>
      </PageSection>
      <PageSection id="tpl-email" title="Emails" sub="What is sent, and from where.">
        <SetupCard id="tpl-send" title="Sending" sub="The address emails come from and the weekly summary." canEdit
          dirty={dirty} onSave={save} onCancel={() => setV(kept)}
          view={<DL items={[{ label: 'Sent from', value: orNotSet(kept.from) }, { label: 'Weekly summary', value: kept.weekly ? 'On' : 'Off' }]} />}>
          <div className="n-form-grid">
            <Field label="Sent from" htmlFor="tpl-f-from"><input id="tpl-f-from" className="n-input" type="email" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} /></Field>
            <Field label="Weekly summary" hint="Each Monday morning."><Switch label="Weekly summary" on={v.weekly} onChange={(x) => setV({ ...v, weekly: x })} /></Field>
          </div>
        </SetupCard>
      </PageSection>
      <PageSection id="tpl-people" title="People" sub="Who each email goes to: whoever holds the job on Permissions › Jobs.">
        <SetupCard id="tpl-who" title="Who is told" sub="Changed on Permissions › Jobs." canEdit={false}
          view={<DL items={[{ label: 'The collections lead', value: 'Pat Example' }, { label: 'The attorney', value: orNotSet(null, 'Nobody holds this job') }]} />} />
      </PageSection>
    </SetupPage>
  );
}

export default function TemplateExample({ template }: { template: PageTemplate | 'setup' }) {
  if (template === 'setup') return <SetupExample />;
  const h = HEAD[template];
  const head = <PageHead crumbs={[{ label: 'Design system', href: '/design' }, { label: 'Templates' }]} title={h.title} lede={h.lede} short={h.short}
    actions={template === 'list' ? <Button variant="primary">Open a case</Button> : undefined} />;

  if (template === 'beside') {
    return (
      <Page template="beside">
        <div className="n-beside">
          <RegList title="Cases" items={ROWS.map((r) => ({ id: r.id, href: '#', a: r.tenant, b: <Money value={r.owed} />, c: `${r.property}\u00a0· ${r.unit}`, d: `${r.days} days`, text: r.tenant }))}
            currentId="1" stickyKey="design.tpl" />
          <div className="n-stack loose">{head}<Record /></div>
        </div>
      </Page>
    );
  }
  return (
    <Page template={template}>
      {head}
      {template === 'list' && <><Figures items={FIGS} /><Table /></>}
      {template === 'detail' && <Record />}
      {template === 'dashboard' && (
        <div className="n-dash">
          <div>
            <Card><CardHead title="Needs you today" />
              <Band>Collections</Band>
              <QueueRow state="attention" count={3} title="Promises to pay due today" line="Check each ledger and log the result" badge={<Badge tone="warn">Today</Badge>} href="#" go="Open the list" />
              <QueueRow state="blocked" title="Court date tomorrow: J. Okafor" line="The attorney has the file" badge={<Badge tone="stop">Tomorrow</Badge>} href="#" go="Open the case" />
              <QueueRow state="todo" title="Monthly review is ready" line="18 tenants to decide" href="#" go="Start the review" />
            </Card>
            <Table />
          </div>
          <div>
            <Kpi label="Owed across open cases" value={<Money value={52219.48} />} meter={38} sub="38% is in court" />
            <Kpi label="Collected this month" value={<Money value={18440.12} />} />
            <Kpi label="Cases opened" value="9" />
          </div>
        </div>
      )}
      {template === 'flow' && (
        <div className="n-flow">
          <div className="n-flow-map">
            <StepList phases={[
              { title: 'Prepare', steps: [{ key: 'a', label: 'Start the run', state: 'done' }, { key: 'b', label: 'Time cards', state: 'done', tag: '0 open' }] },
              { title: 'Check the figures', steps: [{ key: 'c', label: 'Load the Preview register', state: 'done' }, { key: 'd', label: 'Review the back-charges', state: 'now', n: 6, current: true }] },
              { title: 'Approve & process', steps: [{ key: 'e', label: 'Approval', state: 'locked', tag: 'Waiting' }, { key: 'f', label: 'Process in Fingercheck', state: 'todo', n: 8, tag: 'In Fingercheck' }] },
            ]} />
          </div>
          <div className="n-flow-main">
            <Card><CardHead title="Review the back-charges" sub="Owners are billed from these figures." /><CardBody>
              <StepFoot left={<Button variant="ghost">Skip this step</Button>} reason="Unlocks when bills and invoices match" action={<Button variant="primary" disabled>These figures are right</Button>} />
            </CardBody></Card>
            <Table />
          </div>
        </div>
      )}
      {template === 'form' && (
        <div className="n-form-page n-form-cols">
          {['Letters', 'The monthly review', 'Calls', 'Who is told'].map((t) => (
            <Card key={t}><CardHead title={t} sub="What this setting covers, in one line." /><CardBody>
              <div className="n-form-grid">
                <Field label="Days after the notice" htmlFor={`f-${t}-1`}><input id={`f-${t}-1`} className="n-input" defaultValue="14" /></Field>
                <Field label="Sent from" htmlFor={`f-${t}-2`}><input id={`f-${t}-2`} className="n-input" defaultValue="collections@example.com" /></Field>
              </div>
            </CardBody></Card>
          ))}
        </div>
      )}
      {template === 'reading' && (
        <Card className="n-reading"><CardBody>
          <div className="n-stack">
            {Array.from({ length: 4 }, (_, i) => <p key={i}>Each month the review lists every tenant who owes more than a month's rent and has no case yet. For each one,
              decide whether to send a notice to quit, wait, or note why not; the decision is kept with the tenant so next month starts from it.</p>)}
            <Footnote>Invented text: this page only shows how the template sits at each width.</Footnote>
          </div>
        </CardBody></Card>
      )}
    </Page>
  );
}
