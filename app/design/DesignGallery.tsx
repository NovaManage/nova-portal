'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/Toast';
import { SkeletonPage } from '@/components/Skeleton';
import { Hidden } from '@/components/Hidden';
import {
  Alert, Attention, Badge, Band, Button, Card, CardBody, CardFoot, CardHead, Confirm, Count, DataTable, DialogSteps, DL, Drawer,
  Empty, Field, Figures, Footnote, Joined, Kpi, LinkButton, Mark, Money, Page, PageHead, Pills, QueueRow, Section, Seg, Skeleton, PillLinks, TabLinks, Crumbs, Dialog, ServerTable, AuthLayout, AuthNote, Standalone,
  StepFoot, StepList, Tabs, Timeline, Conversation, Toolbar, Icon, Levels, SettingRow, fmtDate, fmtTime, fmtPct, type Column,
  Freshness, BarList, SaveBar, Months, BarChart, RankList, ShareList, Spark, Journey, Switch, Disclosure, Split, fmtCompact, fmtMoney, FileDrop, DropZone, MultiSelect, Fold, Menu, DatePicker,
  Sections, PageSection, PressFeedback, Thumbs,
  Chip, CountSpark, TextButton, RowButton, RowToggle, DayGrid, DayCell, DayStack, TimeGrid, MonthGrid, Issues, Issue,
  BigChoices, QtyStepper, PhotoField, UnitPicker, DoneMark, PropertyFilter, PropertyPicker, PropertySelect, PlaceMap,
} from '@/components/ui';
import { MEANINGS, MEANING, stateTone } from '@/lib/states';
import { buildFoundation, formChoices, NO_PICK, type PropertyPick } from '@/lib/property-foundation';
import PasswordField from '@/components/PasswordField';

/* Invented data only. */
// The shared property filter works off the one property foundation (Rent Manager properties, their parts, the groups).
const G_FOUNDATION = buildFoundation(
  [
    { id: 'p1', name: 'Maple Court', parent_property_id: null, rm_location_id: 900, rm_property_id: 1, active: true },
    { id: 'p1a', name: 'North Wing', parent_property_id: 'p1', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'p1a1', name: '7 North Street', parent_property_id: 'p1a', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'p1a2', name: '9 North Street', parent_property_id: 'p1a', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'p1b', name: '2 South Street', parent_property_id: 'p1', rm_location_id: null, rm_property_id: null, active: true },
    { id: 'p2', name: '12 Elm Street', parent_property_id: null, rm_location_id: 900, rm_property_id: 2, active: true },
    { id: 'p3', name: 'Birch Plaza', parent_property_id: null, rm_location_id: 901, rm_property_id: 7, active: true },
  ],
  [{ id: 'g1', name: 'Riverside portfolio', kind: 'portfolio', active: true, members: ['p1', 'p2'] }],
  [{ location_id: 900, location_name: 'Riverside', property_id: 1, short_name: 'MC', name: 'Maple Court' }, { location_id: 901, location_name: 'Elm Ridge', property_id: 7, short_name: 'BP', name: 'Birch Plaza' }],
  [], [], { levels: 'groups' },
);
// North Wing has buildings under it: outside Insurance it is a property group, never a property to pick.
const G_CHOICES = formChoices(G_FOUNDATION);
const G_ROWS = ['p1', 'p1', 'p1a', 'p1a1', 'p1a1', 'p1a2', 'p1b', 'p2', 'p3', 'p3'];
type Bill = { id: string; bill: string; location: string; lines: number; payroll: number; contractors: number; load: number; total: number; tie?: boolean };
const BILLS: Bill[] = [
  { id: '1', bill: 'Riverside payroll', location: 'Riverside', lines: 42, payroll: 1940.22, contractors: 0, load: 0, total: 1940.22 },
  { id: '2', bill: 'Riverside contractors', location: 'Riverside', lines: 5, payroll: 0, contractors: 1585.12, load: 380.43, total: 1965.55 },
  { id: '3', bill: 'Elm Ridge payroll', location: 'Elm Ridge', lines: 19, payroll: 8694.14, contractors: 0, load: 0, total: 8694.14, tie: true },
  { id: '4', bill: 'Elm Ridge refund', location: 'Elm Ridge', lines: 1, payroll: -120.5, contractors: 0, load: 0, total: -120.5 },
];
const COLS: Column<Bill>[] = [
  { key: 'bill', label: 'Bill', render: (r) => <>{r.bill}{r.tie && <> <Badge tone="stop">Doesn’t match</Badge></>}</> },
  { key: 'location', label: 'Location' },
  { key: 'lines', label: 'Lines', kind: 'num' },
  { key: 'payroll', label: 'Payroll', kind: 'money', total: 'sum' },
  { key: 'contractors', label: 'Contractors', kind: 'money', total: 'sum' },
  { key: 'load', label: '24% load', kind: 'money', total: 'sum' },
  { key: 'total', label: 'Total', kind: 'money', total: 'sum' },
];
const COLOURS: Array<[string, string]> = [
  ['--ink-900', 'Words'], ['--ink-700', 'Secondary words, labels'], ['--ink-500', 'Muted words'], ['--ink-400', 'Field borders'],
  ['--line', 'Hairlines, card edges'], ['--line-soft', 'Rules inside a card'], ['--paper', 'The page'], ['--paper-2', 'Bands inside a card'],
  ['--surface', 'Cards, header, fields'], ['--gold-700', 'Main action, current tab'], ['--gold-500', 'Logo gold: marks only'],
  ['--ok-700', 'Done'], ['--warn-700', 'Needs attention'], ['--stop-700', 'Blocked, late'], ['--info-700', 'Information'],
];

const SECTIONS: Array<[string, string]> = [
  ['s-templates', 'Templates'], ['s-colour', 'Colour'], ['s-type', 'Type'], ['s-buttons', 'Buttons'], ['s-fields', 'Fields'],
  ['s-badges', 'Badges'], ['s-figures', 'Figures'], ['s-tabs', 'Tabs'], ['s-table', 'Table'], ['s-alerts', 'Messages'], ['s-issues', 'Problems and fixes'],
  ['s-queue', 'Queue'], ['s-record', 'Record'], ['s-steps', 'Steps'], ['s-levels', 'Levels'], ['s-charts', 'Charts'],
  ['s-tiles', 'Tiles'], ['s-journey', 'Journey'], ['s-fold', 'File drop'], ['s-menu', 'Menu'], ['s-datepick', 'Date picker'], ['s-worklist', 'Work list'], ['s-daygrid', 'Day grid'], ['s-dialogs', 'Dialogs'],
  ['s-compliance-additions', 'Freshness and bars'], ['s-signed-out', 'Signed-out door'], ['s-shell', 'Shell and frames'],
  ['s-textbutton', 'Text buttons'], ['s-chips', 'Chips'], ['s-coll-audit', 'Record strip'], ['s-setlist', 'Settings'],
  ['s-tall', 'Tall card'], ['s-checkcols', 'Tick list'],
];

const TEMPLATES: Array<[string, string, string]> = [
  ['list', 'List', 'A register or queue across the full width.'],
  ['detail', 'Detail', 'One record, with Needs attention and the actions beside it.'],
  ['beside', 'Detail beside its register', 'Records worked one after another; the register folds away on a laptop.'],
  ['dashboard', 'Dashboard', 'The work first, key figures beside it.'],
  ['flow', 'Flow', 'Long work with gates: the map of steps beside the step in hand.'],
  ['form', 'Form', 'Settings at reading width; cards side by side on a wide screen.'],
  ['reading', 'Reading', 'Long text at its measure.'],
];

export default function DesignGallery() {
  const [tab, setTab] = useState<'one' | 'two' | 'three'>('one');
  const [wl, setWl] = useState('a');
  const [pill, setPill] = useState<'all' | 'late'>('all');
  const [stages, setStages] = useState<string[]>(['quit_review']);
  const [mapPick, setMapPick] = useState<string | null>(null);
  const [place, setPlace] = useState<PropertyPick>(NO_PICK);
  const [seg, setSeg] = useState<'bill' | 'property'>('bill');
  const [drawer, setDrawer] = useState(false);
  const [doorPw, setDoorPw] = useState('invented');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lvA, setLvA] = useState('view');
  const [lvB, setLvB] = useState('none');
  const [sw, setSw] = useState(true);
  const [picked, setPicked] = useState<string[]>(['p1']);
  const [one, setOne] = useState<string | null>(null);
  const [shellDialog, setShellDialog] = useState(false);
  const toast = useToast();

  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Home', href: '/home' }, { label: 'Design system' }]} title="Design system"
        lede="Every part the portal is built from, drawn by the real components with invented figures. A new page uses only these; anything new is added here first." />

      <PillLinks label="Sections" current="" items={SECTIONS.map(([id, label]) => ({ href: `#${id}`, label }))} />

      <Section title="Page templates" id="s-templates">
        <p className="n-sub n-m0">Every page is built on one of these. Each opens full-size so it can be seen at any width, from a phone to an ultrawide.</p>
        <div className="n-grid auto">
          {TEMPLATES.map(([key, name, line]) => (
            <Card key={key}><CardBody><div className="n-stack tight">
              <h3 className="n-h3">{name}</h3>
              <p className="n-sub n-m0">{line}</p>
              <Link href={`/design/templates/${key}`} className="n-link arrow sm">Open full-size</Link>
            </div></CardBody></Card>
          ))}
        </div>
      </Section>

      <Section title="Colour" id="s-colour">
        <Card clip><ul className="n-swatches">
          {COLOURS.map(([v, use]) => (
            <li key={v}>
              <span className="n-swatch-chip" style={{ '--c': `var(${v})` } as React.CSSProperties} />
              <span className="n-swatch-name"><span className="n-tabular n-block">{v}</span><span className="n-sub n-block">{use}</span></span>
            </li>
          ))}
        </ul></Card>
      </Section>

      <Section title="Type" id="s-type">
        <Card><CardBody>
          <div className="n-stack">
            <div className="n-display">Display, 34: Good morning</div>
            <h3 className="n-h1">Page title, 30: Pay run, Nov 8 – 21, 2026</h3>
            <div className="n-h2">Dialog title, 24: Cancel UMB-100417</div>
            <div className="n-h3">Card title, 16: Bills to owners</div>
            <p className="n-m0 n-measure">Body, 14.5: the refund decides the write-off. Months after the cancellation come off in full; the cancellation month takes the difference.</p>
            <div className="n-label">Label, 12.5: Monthly accrual</div>
            <div className="n-kpi-value n-tabular"><Money value={40960.74} />  <Money value={-1284.5} />  <Money value={0} />  <Money value={876395} whole /></div>
            <div className="n-sub">Dates and times: {fmtDate('2026-11-16')}&nbsp;· {fmtTime('2026-11-16T11:20:00Z')}&nbsp;· percentages {fmtPct(91.04)} and {fmtPct(-3.2)}</div>
          </div>
        </CardBody></Card>
      </Section>

      <Section title="Buttons and links" id="s-buttons">
        <div className="n-row">
          <Button variant="primary">These figures are right</Button>
          <Button>Pull again</Button>
          <Button variant="ghost">Show me how</Button>
          <Button variant="danger">Cancel and write off <span className="n-amount">$3,376.99</span></Button>
          <Button variant="quiet-danger">Delete this policy…</Button>
          <Button busy={busy} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 1600); }}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button disabled>Unlocks when the bills match</Button>
          <Button size="sm">Small</Button>
          <Button icon aria-label="Close"><Icon name="close" /></Button>
          <LinkButton href="/design">A link that looks like a button</LinkButton>
          <TextButton arrow>Open the notice</TextButton>
        </div>
        <div className="n-stack tight">
          <h3 className="n-h3">While the server answers</h3>
          <p className="n-muted n-m0">Whatever is pressed shows it at once, until the answer (and the page’s refresh after it) is back:
            a button shows its spinner, a link or anything else dims. Nothing else on the page moves.
            Nothing to add on a page: <code>PressFeedback</code> watches every press, from the root layout.</p>
          <PressFeedback specimen />
        </div>
      </Section>

      <Section title="Fields" id="s-fields">
        <Card><CardBody>
          <div className="n-form-grid">
            <Field label="Cancellation date" htmlFor="d-1"><input id="d-1" className="n-input" type="date" defaultValue="2026-08-15" /></Field>
            <Field label="Refund received" htmlFor="d-2" optional hint="As the carrier wrote it, before fees."><input id="d-2" className="n-input money" placeholder="0.00" /></Field>
            <Field label="Carrier" htmlFor="d-3"><select id="d-3" className="n-select"><option>Liberty Shield</option><option>Northstar</option></select></Field>
            <Field label="Policy number" htmlFor="d-4" error="That number is already on another policy."><input id="d-4" className="n-input" defaultValue="UMB-100417" aria-invalid="true" /></Field>
            <fieldset className="n-choices span-2">
              <legend>Basis</legend>
              <label className="n-choice"><span><input type="radio" name="b" defaultChecked />Pro rata</span><small>By days left</small></label>
              <label className="n-choice"><span><input type="radio" name="b" />Short rate</span><small>Carrier keeps a penalty</small></label>
              <label className="n-choice"><span><input type="radio" name="b" />Flat</span><small>Back to the start</small></label>
            </fieldset>
            <label className="n-check"><input type="checkbox" defaultChecked /> Only where this person differs</label>
          </div>
        </CardBody></Card>
      </Section>

      <Section title="Badges, counts and marks" id="s-badges">
        <div className="n-row">
          <Badge tone="ok">In force</Badge><Badge tone="warn">16 days</Badge><Badge tone="stop">24 days late</Badge>
          <Badge tone="info">Investigating</Badge><Badge>Draft</Badge><Badge tone="gold">Current</Badge>
          <Badge tone="plum">Umbrella</Badge><Badge tone="teal">Package</Badge><Badge tone="rose">Flood</Badge>
          <Count n={3} /><Count n={8} tone="quiet" /><Count n={2} tone="stop" />
          <Mark state="done" label="Done" /><Mark state="now">6</Mark><Mark state="now" label="Next" /><Mark state="today" label="Due today" /><Mark state="attention" label="Needs attention" />
          <Mark state="blocked" label="Blocked" /><Mark state="todo">7</Mark><Mark state="locked" label="Locked" />
        </div>
        <div className="n-stack tight">
          <h3 className="n-h3">States: one meaning, one colour</h3>
          <p className="n-sub n-m0">Every module says which of these each of its states is (lib/states.ts), so a state means the same colour on every page.</p>
          <div className="n-row" aria-label="The state meanings">
            {MEANINGS.map((m) => <Badge key={m} tone={stateTone(m)}>{MEANING[m].label}</Badge>)}
          </div>
        </div>
        <p className="n-m0">Above the average month: <Joined items={[<TextButton key="d">December $7,200</TextButton>, <TextButton key="j">January $9,000</TextButton>, <TextButton key="a">April $3,600</TextButton>]} /></p>
      </Section>

      <Section title="Figure rail and key figures" id="s-figures">
        <Figures label="Run totals" items={[
          { label: 'Payroll, gross + employer tax', value: <Money value={40960.74} /> },
          { label: 'Contractor back-charge', value: <Money value={9158.27} /> },
          { label: 'Billed to owners', value: <Money value={32242.01} />, href: '/design' },
          { label: 'Pay type', value: 'Escrow', word: true, sub: 'no direct cash' },
          { label: 'Needs action', value: '2', tone: 'stop', onClick: () => {}, pressed: true },
        ]} />
        <div className="n-grid c3">
          <Kpi label="Collections&nbsp;· collected of charged" value="79.25%" meter={79.25} sub={<span className="n-tabular"><Money value={1264310.42} /> of <Money value={1595309.18} /></span>} />
          <Kpi label="Insurance&nbsp;· premium in force" value={<Money value={876395} whole />} sub="64 live policies&nbsp;· 25 drafts to finish" />
          <Kpi label="Compliance&nbsp;· inspected within 5 days" value="91%" meter={91} sub="78 move-outs in the last 60 days" />
        </div>
      </Section>

      <Section title="Tabs, pills and switches" id="s-tabs">
        <Tabs label="Example" value={tab} onChange={setTab} items={[{ key: 'one', label: 'Overview' }, { key: 'two', label: 'Schedule', count: 12 }, { key: 'three', label: 'Notices', count: 1 }]} />
        <div className="n-row between">
          <Pills label="Show" value={pill} onChange={setPill} items={[{ key: 'all', label: 'Everything', count: 9 }, { key: 'late', label: 'Past due', count: 3 }]} />
          <Seg label="Show bills by" value={seg} onChange={setSeg} items={[{ key: 'bill', label: 'By bill' }, { key: 'property', label: 'By property' }]} />
        </div>
        <MultiSelect label="Stage" all="Every open stage" noun="stages" value={stages} onChange={setStages}
          items={[{ key: 'served', label: 'Served', count: 12 }, { key: 'pre_quit', label: 'PM calls', count: 4 }, { key: 'quit_review', label: 'Quit-day review', count: 7 }]} />
        <div className="n-row">
          <select className="n-select" aria-label="Crew (example)"><option>Every crew</option></select>
          <MultiSelect size="md" label="Open tasks" all="Any open task" noun="tasks" value={stages} onChange={setStages}
            items={[{ key: 'served', label: 'Paint', count: 31 }, { key: 'pre_quit', label: 'Clean', count: 28 }, { key: 'quit_review', label: 'Flooring', count: 9 }]} />
          <span className="n-sub">Full size (size=&quot;md&quot;), beside full-size drop-downs</span>
        </div>
        <div className="n-row">
          <MultiSelect form noAll bulk label="Brokers" all="No broker chosen" noun="brokers" value={stages} onChange={setStages}
            items={[{ key: 'served', label: 'Avery Example (Example Realty)' }, { key: 'pre_quit', label: 'Jordan Sample' }, { key: 'quit_review', label: 'Riley Placeholder (Sample Homes)' }]} />
          <span className="n-sub">In a form, with Select all and Select none (bulk, noAll): nothing chosen means none</span>
        </div>
        <div className="n-row">
          <PropertyFilter foundation={G_FOUNDATION} rows={G_ROWS} value={place} onChange={setPlace} />
          <span className="n-sub">PropertyFilter: location, portfolio, group and property, from the one property foundation; a property includes its buildings, shown indented under it and ticked with it; a part with buildings under it (North Wing) is a property group</span>
        </div>
        <Field label="Properties they cover (PropertyPicker: a property takes its buildings; property groups beside it)" htmlFor="g-picker">
          <PropertyPicker id="g-picker" choices={G_CHOICES} value={picked} onChange={setPicked} />
        </Field>
        <Field label="Property (PropertySelect: one property, a building or a property group)" htmlFor="g-select">
          <PropertySelect id="g-select" choices={G_CHOICES} value={one} onChange={setOne} none="Not tied yet" />
        </Field>
        <Field label="Properties (in a form: as wide as the field, no “Every …” line)" htmlFor="g-multi-form">
          <MultiSelect id="g-multi-form" form noAll label="Properties" all="Choose the properties" noun="properties" value={stages} onChange={setStages}
            items={[{ key: 'served', label: 'Maple Court' }, { key: 'pre_quit', label: 'Harbor View' }, { key: 'quit_review', label: 'Elm Street Apartments' }]} />
        </Field>
      </Section>

      <Section title="Table" id="s-table">
        <Card clip>
          <CardHead title="Bills to owners" actions={<Seg label="Show bills by" value={seg} onChange={setSeg} items={[{ key: 'bill', label: 'By bill' }, { key: 'property', label: 'By property' }]} />} />
          <Toolbar end={<Button size="sm">Download</Button>}>
            <div className="n-search"><Icon name="search" /><input className="n-input sm" placeholder="Find a bill" aria-label="Find a bill" /></div>
          </Toolbar>
          <DataTable columns={COLS} rows={BILLS} rowKey={(r) => r.id} stickyKey="design.bills" attention={(r) => !!r.tie}
            totalsLabel={(rs) => `Total, ${rs.length} bills`} />
        </Card>
        <Card clip>
          <CardHead title="The whole first, then the first few" sub="totalsTop puts the total over the rows; pageSize with showAll holds the rest behind one button. Sorting and the total cover every row." />
          <DataTable caption="Bills, total first" columns={COLS} rows={BILLS} rowKey={(r) => r.id} stickyKey="design.bills.top" pageSize={2} showAll="bills" totalsTop
            totalsLabel={(rs) => `Total, ${rs.length} bills`} />
        </Card>
        <Card clip>
          <CardHead title="A table with no rows" sub="It always says so, never headings over nothing. Give empty an Empty with the reason and the next step; this is what shows without one." />
          <DataTable caption="Bills, none and no reason given" columns={COLS} rows={[]} rowKey={(r) => r.id} stickyKey="design.bills.none" />
        </Card>
        <Card clip>
          <CardHead title="A table still being read" sub="loading holds the rows, the total and the button open, so nothing under the table moves." />
          <DataTable caption="Bills, still being read" columns={COLS} rows={[]} rowKey={(r) => r.id} stickyKey="design.bills.loading" pageSize={2} showAll="bills" loading={BILLS.length} totalsTop
            totalsLabel={() => 'Total'} />
        </Card>
        <Footnote>Every column sorts; the order is remembered for the session. Negatives are in brackets. On a phone each row is a card; a column marked <code>phoneWide</code> (a select of long names) takes the card’s whole width.</Footnote>
      </Section>

      <Section title="Messages, empty and loading" id="s-alerts">
        <Alert tone="stop" title={<>Bills and invoices don’t match: out by <Money value={6163.19} />.</>} action={{ href: '/design', label: 'Find the gap' }}>The invoices are short on Elm Ridge. Fix this before the approver sees the figures.</Alert>
        <Alert tone="warn" title="Taxes and fees are fully earned.">The refund is worked out on the premium without them.</Alert>
        <Alert tone="ok" title="Read from Rent Manager at 6:20 AM.">Everything on this page is up to date.</Alert>
        <Alert slim tone="ok" title="Nothing owed now: the tenant paid after the NTQ.">The case waits, not late, until the 11th of next month; then the balance is checked again.</Alert>
        <Alert slim tone="stop" title="No signed NTQ on file." tools={<Button size="sm" variant="primary">Upload the served NTQ</Button>}>Upload the signed, served NTQ before the file goes to the attorney.</Alert>
        <div className="n-grid c3">
          <Card><Empty title="No claims here">Nothing matches these filters. Clear them to see every claim.</Empty></Card>
          <Card><Empty ok title="Nothing needs you today">Every module is on track.</Empty></Card>
          <Card><CardBody><Skeleton lines={3} /></CardBody></Card>
        </div>
      </Section>

      <Section title="A problem and its fix" id="s-issues">
        <p className="n-sub n-m0">What stops a piece of work, one line each: what is wrong, the one thing it concerns, and the one button that goes where it is fixed. Figures only when they are the point; the working folds under Show the figures.</p>
        <Issues title="What stops this step (3)" foot="Can’t put it right now? Skip this step with a reason (below, on the left).">
          <Issue tone="stop" what="Bills against invoices: doesn’t match" item="Out by $11.73: ELM is billed but reaches no invoice."
            fix={{ label: 'Find the gap', href: '#s-issues' }}
            figures={<ul><li>Bills $48,210.55</li><li>Invoices $48,198.82</li></ul>} />
          <Issue tone="stop" what="Riverside: the Rent Manager mapping is not confirmed" item="Its bills cannot post until the location, vendor and accounts are confirmed."
            fix={{ label: 'Confirm the mapping', onClick: () => toast('The mapping would open here.') }} />
          <Issue tone="warn" what="2 items not ticked in Fingercheck" item="Do each at Payroll Entry, then tick it here."
            fix={{ label: 'Open the list', href: '#s-issues' }} skip="Each can be ticked off as skipped, with a note saying why." />
        </Issues>
        <Issues title="Waiting">
          <Issue tone="wait" what="The portal is looking for the processed checks" item="Every 2 minutes since 9:40 AM, for an hour. Nothing to do." />
        </Issues>
      </Section>

      <Section title="Queue (Home)" id="s-queue">
        <p className="n-sub n-m0">Home puts each module's work in its own card; from 1600px they sit two across. <code>Band</code> heads a group of rows inside one card.</p>
        <div className="n-wide-cols">
          <Card clip>
            <CardHead level={3} title="Insurance" actions={<Count n={2} tone="quiet" label="2 items" />} />
            <QueueRow state="blocked" title="Cancellation notice past its answer date" line="The answer was due Oct 11." where={['UMB-100417', 'Umbrella', 'Maple Court']} badge={<Badge tone="stop">24 days late</Badge>} href="/design" go="Open the notice" />
            <QueueRow state="attention" count={3} title="3 renewals to start: expiring within 40 days" line="Next: PKG-100417, expires Dec 1" badge={<Badge tone="warn">16 days</Badge>} href="/design" go="Start renewals" />
          </Card>
          <Card clip>
            <CardHead level={3} title="Collections" actions={<Count n={1} tone="quiet" label="1 item" />} />
            <Band>Monthly review</Band>
            <QueueRow state="todo" count={8} title="8 tenants to decide in the monthly review" line="Read from Rent Manager Nov 15" href="/design" go="Open the review" />
          </Card>
        </div>
        <div className="n-kpis">
          <Kpi label="Insurance&nbsp;· premium in force" value={<Money value={876395} whole />} sub="64 live policies" />
          <Kpi label="Collections&nbsp;· open cases" value="78" sub="1 NTQ&nbsp;· 77 with the attorney" />
        </div>
      </Section>

      <Section title="Record: needs attention, details, history" id="s-record">
        {/* Tabbed: the tabs have their own row, so the side column starts level with the first card. */}
        <div className="n-detail tabbed">
          <div className="n-detail-tools">
            <Menu text="Actions" label="Actions for the record example" items={[{ heading: 'Change the cover' }, { label: 'Record an endorsement', onSelect: () => {} }]} />
          </div>
          <div className="n-detail-tabs">
            <Tabs label="Record example" value={tab} onChange={setTab} items={[{ key: 'one', label: 'Record' }, { key: 'two', label: 'Schedule', count: 12 }, { key: 'three', label: 'Notices', count: 1 }]} />
          </div>
          <div className="n-detail-main">
            <Card><CardHead title="Policy details" actions={<Button size="sm">Edit</Button>} /><CardBody>
              <DL items={[{ label: 'Carrier', value: 'Liberty Shield' }, { label: 'Broker', value: 'Coastal Risk Partners' }, { label: 'Taxes and fees', value: <Money value={312.4} /> }, { label: 'Named insured', value: 'Nova Realty LLC' }]} />
            </CardBody><CardFoot><span className="n-sub">Changed by the office on Nov 2, 4:10 PM</span><TextButton>Undo</TextButton></CardFoot></Card>
            <Card><CardHead title="Latest" /><CardBody>
              <Timeline items={[{ when: 'Oct 19', what: <>Judgment entered for <Money value={7320.4} /></> }, { when: 'Oct 2', what: 'Court date: tenant did not appear', who: 'Logged by the office' }]} />
            </CardBody></Card>
            <Card><CardHead title="Conversation" sub="Theirs on the left, ours on the right, oldest first (Leasing's Zillow chat)." /><CardBody>
              <Conversation items={[{ id: '1', mine: false, text: 'Is the two bedroom on Example Street still available?', meta: 'The renter · Dec 14, 9:12 AM' },
                { id: '2', mine: true, text: 'It is! Would Saturday at 11 work for a showing?', meta: 'The leasing agent · Dec 14, 9:40 AM' }]} />
            </CardBody></Card>
          </div>
          <div className="n-detail-side">
            <Attention items={[{ title: 'The journals are $0.04 short of the premium', line: 'Posted $9,180.00 against $9,180.04.', href: '/design', linkLabel: 'See the journal' }, { title: 'Non-renewal notice to answer', line: 'Answer by Dec 5.', tone: 'warn', href: '/design', linkLabel: 'Open the notice' }]} />
            <Attention items={[]} />
          </div>
        </div>
      </Section>

      <Section title="Step map and step foot (a long piece of work)" id="s-steps">
        <div className="n-flow">
          <div className="n-flow-map">
            <StepList phases={[
              { title: 'Prepare', steps: [{ key: 'a', label: 'Start the run', state: 'done' }, { key: 'b', label: 'Time cards', state: 'done', tag: '0 open' }] },
              { title: 'Check the figures', steps: [{ key: 'c', label: 'Load the Preview register', state: 'done' }, { key: 'd', label: 'Review the back-charges', state: 'now', n: 6, current: true }] },
              { title: 'Approve & process', steps: [{ key: 'e', label: 'Approval', state: 'locked', tag: 'Waiting' }, { key: 'f', label: 'Process in Fingercheck', state: 'todo', n: 8, tag: 'In Fingercheck' }] },
            ]} />
          </div>
          <div className="n-flow-main">
            <Card><CardBody>
              <div className="n-stack">
                <div className="n-label">Step 6 of 12&nbsp;· In the portal</div>
                <div className="n-h2">Review the back-charges</div>
                <p className="n-m0">Why: owners are billed from these figures. Done when: bills and invoices match to the cent.</p>
                <StepFoot left={<Button variant="ghost">Skip this step</Button>} reason="Unlocks when bills and invoices match" action={<Button variant="primary" disabled>These figures are right</Button>} />
              </div>
            </CardBody></Card>
            <Card><CardBody><DialogSteps steps={['Details', 'Review what posts', 'Confirm']} at={1} /></CardBody></Card>
          </div>
        </div>
      </Section>

      <Section title="Levels, settings and unsaved changes" id="s-levels">
        <Card>
          <CardHead title="What they can see and do" sub="Each area is None, View or Edit." />
          <CardBody>
            <SettingRow title="Pay runs" hint="Runs, their steps and figures, bills and approval."
              meta={lvA !== 'view' ? <Badge tone="warn">Own setting&nbsp;· template gives View</Badge> : undefined}
              control={<Levels label="Pay runs" value={lvA} onChange={setLvA} options={[
                { key: 'none', label: 'None', tone: 'none' }, { key: 'view', label: 'View', tone: 'view' }, { key: 'edit', label: 'Edit', tone: 'edit' }]} />}
              more={<div className="n-setnest"><span className="n-label">Employee</span>
                <SettingRow sub title="Hourly rate" meta={<Badge tone="outline">Sensitive</Badge>}
                  control={<Levels label="Hourly rate" value={lvB} onChange={setLvB} locked={lvB === 'none'} options={[
                    { key: 'none', label: 'None', tone: 'none' }, { key: 'view', label: 'View', tone: 'view' },
                    { key: 'edit', label: 'Edit', tone: 'edit', blocked: lvA !== 'edit' ? 'Pay runs is not Edit. Raise the area first.' : undefined }]} />} />
              </div>} />
          </CardBody>
        </Card>
        <SaveBar title="2 changes for an invented person not applied yet" line="Gains Edit on Pay runs; loses access to Hourly rate"
          actions={<><Button>Discard</Button><Button variant="primary">Review and apply</Button></>} />
      </Section>

      <Section title="Month strip and charts" id="s-charts">
        {/* A report's summary in words, above its figures (Insurance › Reports, owner Nov 26 2026). */}
        <Card><CardBody><p className="n-summary">In 2026 Nova pays <strong>$501,250</strong> for insurance on <strong>14 properties</strong>,
          <strong> 6.9% more</strong> than in 2025. Package policies are <strong>35%</strong> of it.</p></CardBody></Card>
        <div className="n-grid c2">
          <Card><CardHead title="Insurance expense, next twelve months" /><CardBody>
            <Months label="Accrued expense by month" data={['Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'].map((m, i) => ({ label: m, value: i === 4 ? -1200 : i === 7 ? 0 : 30000 + i * 1500 }))} />
          </CardBody></Card>
          <Card><CardHead title="Premium by policy year" /><CardBody>
            <BarChart title="Premium by policy year" gold data={[{ label: '2024', value: 412300 }, { label: '2025', value: 468900 }, { label: '2026', value: 501250 }]} />
          </CardBody></Card>
          <Card><CardHead title="Where the premium sits" /><CardBody>
            <RankList title="Premium by carrier" data={[{ label: 'Liberty Shield', value: 223985, note: '4 policies' }, { label: 'Northstar', value: 146691, note: '3 policies' }, { label: 'Harbor Mutual', value: 35671, note: '1 policy' }]} />
          </CardBody></Card>
          <Card><CardHead title="What we are buying" /><CardBody>
            <ShareList title="Premium by coverage" data={[{ label: 'Package', value: 173312 }, { label: 'Property', value: 45980 }, { label: 'Umbrella', value: 17664 }]} />
          </CardBody></Card>
        </div>
        <Card><CardHead title="Trends in a line" sub="Beside a figure or in a table cell." /><CardBody><div className="n-stack tight">
          <p className="n-m0">Premium, last four years: <Spark values={[9100, 9600, 9180, 10200]} /></p>
          <p className="n-m0">Jobs done per week, counted from zero: <CountSpark values={[4, 6, 5, 8, 7, 9, 6, 10, 8, 11, 9, 12]} label="Jobs done per week" />, and a quiet stretch: <CountSpark values={[0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0, 0]} label="Jobs done per week" /></p>
        </div></CardBody></Card>
      </Section>

      <Section title="Tiles, link list, picklist and checklist" id="s-tiles">
        <Card><CardBody>
          <div className="n-tiles">
            <div className="n-tile"><div className="n-strong">Liberty Shield</div><div className="n-sub">via Coastal Risk&nbsp;· current</div><div className="n-tile-figure"><Money value={9640} whole /></div><span><Badge tone="info">Current broker</Badge></span><Button>Choose this one</Button></div>
            <div className="n-tile" aria-current="true"><div className="n-strong">Northstar</div><div className="n-sub">via Shoreline</div><div className="n-tile-figure"><Money value={8710} whole /></div><span><Badge tone="ok">Best value</Badge></span><Badge tone="ok">Chosen</Badge></div>
          </div>
        </CardBody></Card>
        <div className="n-grid c3">
          <Card clip><CardHead title="Brokers" /><ul className="n-linklist">
            <li><RowButton><span className="n-grow"><span className="n-strong">Coastal Risk</span><span className="n-sub n-block">A contact</span></span><span className="n-tabular">$9,640.00</span></RowButton></li>
            <li><RowButton><span className="n-grow"><span className="n-strong">Elm Street</span></span><span className="n-sub">waiting</span></RowButton></li>
          </ul></Card>
          <Card><CardHead title="Properties covered" /><CardBody><div className="n-picklist">
            <label className="n-check"><input type="checkbox" defaultChecked /> <span className="n-grow">Maple Court</span></label>
            <label className="n-check"><input type="checkbox" /> <span className="n-grow">Elm Ridge</span></label>
          </div></CardBody></Card>
          <Card><CardHead title="Before it can go live" /><CardBody><ul className="n-checklist">
            <li><Mark state="done" /> Carrier recorded</li><li><Mark state="todo" /> Pay type set</li>
          </ul></CardBody></Card>
        </div>
      </Section>

      <Section title="Place map and listing cards" id="s-map">
        <p className="n-sub">A pin per place on a full-colour street map (CARTO’s Voyager tiles from OpenStreetMap, fetched through the portal); drag to move, the wheel or the buttons to zoom, a pin to pick. A picked pin can carry a short card (<code>popup</code>) with links to the full details. Units to lease as cards: the rent first, then the size, the address and the facts. Each town takes a colour, <code>n-hue-1</code> to <code>n-hue-6</code> (category colours only), on its heading, its cards’ top edge and its chip.</p>
        <PlaceMap label="Map (example)" selected={mapPick} onSelect={setMapPick}
          popup={<div className="n-stack tight"><div><div className="n-strong">Example Street</div><div className="n-sub">Riverside, Hartford · 1 unit</div></div>
            <div className="n-map-pop-unit"><div className="n-row between"><span className="n-strong">$1,350 a month</span><Badge tone="ok">Special</Badge></div>
              <div className="n-sub">2 bedrooms · 1 bath · 850 sq ft</div><div className="n-row"><Button size="sm" variant="primary">See all details</Button><Button size="sm">Show in the list</Button></div></div></div>}
          pins={[
          { id: 'a', lat: 41.7637, lng: -72.6851, label: '$1,350', title: 'Example Street, Hartford: 1 unit from $1,350' },
          { id: 'b', lat: 41.7712, lng: -72.6702, label: '3 · $1,225', title: 'Sample Avenue, Hartford: 3 units from $1,225' },
          { id: 'c', lat: 41.6612, lng: -72.7795, label: '$1,480', title: 'Placeholder Road, New Britain: 1 unit from $1,480' },
        ]} />
        <section className="n-stack n-hue-1" aria-label="Example town">
          <div className="n-town"><h2 className="n-town-name">Hartford</h2><span className="n-sub">4 units · from $1,225 · 1 to 2 bedrooms</span></div>
          <div className="n-listings">
            <article className="n-listing" aria-label="Example listing">
              <div className="n-row between"><span className="n-listing-rent">$1,350 <small>a month</small></span><Badge tone="ok">Special</Badge></div>
              <span className="n-listing-shape">2 bedrooms · 1 bath</span>
              <span className="n-listing-where">100 Example Street, 2B<span className="n-sub">Riverside, Hartford</span></span>
              <span className="n-listing-special">First month free on a 13-month lease</span>
              <ul className="n-listing-facts"><li>850 sq ft</li><li>Floor 2</li><li>Heat included</li></ul>
            </article>
          </div>
        </section>
        <div className="n-chips">{[1, 2, 3, 4, 5, 6].map((h) => <span key={h} className={`n-chip n-hue-${h}`}>Town {h}</span>)}</div>
      </Section>

      <Section title="Journey, split, switch, disclosure and save bar" id="s-journey">
        <Card><CardBody>
          <Journey day={36} headline="Quit date&nbsp;· Nov 14" sub="A typical case closes around day 182; this one is on pace."
            track={{ now: 20, ticks: [{ at: 0, on: true }, { at: 2, on: true }, { at: 19, on: true }, { at: 25 }, { at: 40 }], legend: [{ at: 0, label: 'NTQ' }, { at: 25, label: 'Attorney' }, { at: 100, label: 'Day 182', end: true }] }}
            steps={[
              { key: 'a', phase: 'NTQ', state: 'done', label: 'NTQ issued', when: 'Oct 11', day: 'day 0', typical: 'typical 0', badge: { text: 'on pace' } },
              { key: 'b', phase: 'NTQ', state: 'done', label: 'Served', when: 'Oct 15', day: 'day 4', typical: 'typical 6', badge: { text: '9d behind', tone: 'stop' } },
              { key: 'c', state: 'now', label: 'Audit the calls and the balance, then decide', when: 'Nov 14\u00a0· today', badge: { text: 'now', tone: 'gold' }, about: 'The ledger is changed to U&O and the attorney gets the file.' },
              { key: 'd', phase: 'Legal', state: 'ahead', label: 'Filed in court', when: 'around Dec 7', about: 'The attorney files the summons and complaint, usually within a week.' },
            ]} foot="Typical days are the average of every case, counted from the NTQ." />
        </CardBody></Card>
        <Split list={<Card clip><CardHead title="Tenants to decide" sub="3 left" /><ul className="n-linklist">
            <li><RowButton><span className="n-grow"><span className="n-strong">A. Rivera</span><span className="n-sub n-block">Riverside Commons&nbsp;· 100</span></span><span className="n-tabular">$420.00</span></RowButton></li>
            <li><RowButton><span className="n-grow"><span className="n-strong">J. Okafor</span><span className="n-sub n-block">Elm Ridge&nbsp;· 103</span></span><span className="n-tabular">$593.37</span></RowButton></li>
            <li><RowButton><span className="n-grow"><span className="n-strong">M. Chen</span><span className="n-sub n-block">Carriage-Regency&nbsp;· 106</span></span><span className="n-tabular">$766.74</span></RowButton></li>
          </ul></Card>}
          record={<Card><CardBody><div className="n-stack"><b>The chosen record</b><span className="n-sub">Decide here; the next one comes up.</span></div></CardBody></Card>} />
        {/* Sections: a long settings page with the list beside it to jump to (Payroll setup). */}
        <Sections groups={[{ title: 'Before each payroll', items: [{ id: 'gallery-sec-people', label: 'People and emails' }, { id: 'gallery-sec-rem', label: 'Reminders', count: 3 }] }]}>
          <PageSection id="gallery-sec-people" title="People and emails" sub="Who the review, the approval and the notices go to.">
            <Card><CardBody><p className="n-m0">The section’s cards and tables sit under its title.</p></CardBody></Card>
          </PageSection>
          <PageSection id="gallery-sec-rem" title="Reminders" sub="Things to do on every run." actions={<Button size="sm">Add a reminder</Button>}>
            <Card><CardBody><p className="n-m0">Pay Arrive Taxi.</p></CardBody></Card>
          </PageSection>
        </Sections>
        <div className="n-grid c3">
          <Card><CardBody><Field label="Fix automatically" hint="Saved with the form."><Switch label="Fix automatically" on={sw} onChange={setSw} /></Field>
            <Field label="Can send emails" hint="Sets several at once; some are on."><Switch label="Can send emails" on={false} mixed onChange={() => {}} /></Field></CardBody></Card>
          <Card><CardBody><Disclosure summary="How it runs"><p className="n-sub">Folded until wanted.</p></Disclosure></CardBody></Card>
          <Card><CardBody><Thumbs onOpen={() => {}} items={['Before', 'During', 'After'].map((c, i) => ({ key: c, src: '/nova-mark.png',
            alt: `${c} photo`, caption: `Dec ${2 + i}, 2026, 3:0${i} PM\u00a0· ${c}` }))} /></CardBody></Card>
        </div>
        <div className="n-grid c3">
          <Kpi label="Charged this month" value={fmtCompact(1220540.4)} sub={<span className="n-tabular">{fmtMoney(1220540.4)}</span>} />
        </div>
        <div className="n-grid c2">
          <Card><CardBody><DL items={[{ label: 'Docket number', value: <span className="n-code">HFH-CV26-6040026-S</span> }]} /></CardBody></Card>
          <Card><CardBody><Field label="Quit date" htmlFor="g-quit" hint="Counted from the day the NTQ is issued.">
            <span className="n-affix"><input id="g-quit" className="n-input" defaultValue="32" /><span>days after issue</span></span>
          </Field></CardBody></Card>
        </div>
        <SaveBar onSave={() => {}} onDiscard={() => {}} />
      </Section>

      <Section title="File drop, fold, marks and progress" id="s-fold">
        <div className="n-grid c2">
          <FileDrop label="Drop the Check Register (.xls) here" accept=".xls,.xlsx,.csv" onFile={() => {}} />
          <div className="n-stack">
            <FileDrop compact label="Upload the export (.csv)" onFile={() => {}} />
            <FileDrop compact label="Upload letters" accept="application/pdf,image/jpeg" onFiles={() => {}} hint="Several at once: onFiles" />
            <DropZone what="the served NTQ" onFile={() => {}}><Button variant="primary">Upload the served NTQ</Button><span className="n-sub">or drag the PDF onto it</span></DropZone>
            <ul className="n-marks">
              <li><Mark state="done" /><span>The register adds up to its own totals.</span><span /></li>
              <li><Mark state="attention" /><span>3 exceptions open</span><Badge tone="warn">3 to do</Badge></li>
            </ul>
            <div className="n-progress" role="img" aria-label="4 of 12 steps done"><span style={{ '--w': '33%' } as React.CSSProperties} /></div>
          </div>
        </div>
        <Fold title="What has happened on this run" summary="2 entries">
          <Timeline items={[{ when: 'Nov 15, 7:00 AM', what: 'Read from the source: 7 people, 63 lines', who: 'The portal' }]} />
          <div className="n-quote"><span className="n-quote-by">The technician&nbsp;· Nov 12</span><span className="n-quote-text">Tub and surround, tile repair in one bathroom.</span></div>
        </Fold>
      </Section>

      <Section title="Date picker: only some days can be picked" id="s-datepick">
        <p className="n-sub n-m0">A day picked from a calendar where only the days kept can be chosen (here every weekday of an invented November); the rest show faint and can't be picked, and the arrows skip months with nothing in them.</p>
        <GalleryDatePicker />
      </Section>

      <Section title="Row actions: one common action and a menu" id="s-menu">
        <p className="n-sub n-m0">A row shows its common action as a button; the rarely needed ones sit behind its “⋯”. A destructive item is last, after a rule, in brick, and its confirmation carries the weight.</p>
        <div className="n-btn-group">
          <LinkButton size="sm" href="#s-menu">Access</LinkButton>
          <Menu label="More for an invented person" items={[
            { label: 'Rename…', onSelect: () => {} },
            { label: 'Email a password reset…', onSelect: () => {} },
            'divider',
            { label: 'Remove access…', danger: true, onSelect: () => {} },
          ]} />
        </div>
        <p className="n-sub n-m0">A record's actions: one <strong>Actions</strong> button with its arrow, the items under their group's name, each named for what it does. The menu always opens wholly on screen: under the button, right edges together; from the button's left edge where that would run off the left (a phone, the button wrapped to the left of the head); above it with no room below; over it when neither side has room.</p>
        <div className="n-btn-group">
          <Menu text="Actions" label="Actions for an invented policy" items={[
            { heading: 'Change the cover' },
            { label: 'Renew', onSelect: () => {} },
            { label: 'Record an endorsement', onSelect: () => {} },
            'divider',
            { heading: 'End this policy' },
            { label: 'Cancel this policy', danger: true, onSelect: () => {} },
            'divider',
            { label: 'Delete this policy', danger: true, onSelect: () => {} },
          ]} />
        </div>
        <p className="n-sub n-m0">Over a side column of cards (a renewal's Brokers card), <code>block</code> makes it as wide as the column, so it moves with the cards on a narrow window.</p>
        <div className="n-grid c3"><div>
          <Menu block text="Actions" label="Actions for an invented renewal" items={[
            { label: 'View the policy', onSelect: () => {} },
            { label: 'Add a note to the history', onSelect: () => {} },
            'divider',
            { label: 'Cancel this renewal', danger: true, onSelect: () => {} },
          ]} />
        </div></div>
      </Section>

      <Section title="Work list: rows that open in place" id="s-worklist">
        <p className="n-sub n-m0">Many items for a few people (the time-card review): one row per person, whose name opens their items in place, each a line with one main action and the rest under “⋯”. Never a wall of cards.</p>
        <Card clip>
          <DataTable caption="An invented work list" stickyKey="design.worklist" rowKey={(r) => r.id} onRowClick={(r) => setWl(wl === r.id ? '' : r.id)}
            rows={[{ id: 'a', name: 'Lindqvist, Mira', team: 'Nova South', what: 'Early or late punch ×2\u00a0· Missing punch', todo: 3 },
              { id: 'b', name: 'Okafor, James', team: 'SBM maintenance', what: 'Not on a unit', todo: 1 }]}
            columns={[
              { key: 'name', label: 'Employee', render: (r) => <RowToggle open={wl === r.id} onClick={() => setWl(wl === r.id ? '' : r.id)}>{r.name}</RowToggle> },
              { key: 'team', label: 'Department' }, { key: 'what', label: 'On the time card' },
              { key: 'todo', label: 'To do', kind: 'num', render: (r) => <Badge tone="warn">{r.todo}</Badge> },
            ]}
            expanded={(r) => (wl === r.id ? (
              <DataTable caption="Their items" stickyKey="design.worklist.items" rowKey={(i) => i.id} compact
                rows={[{ id: '1', rule: 'Early or late punch', when: 'Mon, Sep 28\u00a0· 6:41 AM', what: 'In at 6:41 AM, 79 min before the 8:00 AM start', main: 'Not an error…' },
                  { id: '2', rule: 'Missing punch', when: 'Fri, Oct 9\u00a0· 7:58 AM', what: 'In at 7:58 AM and never clocked out', main: 'Fixed' }]}
                columns={[{ key: 'rule', label: 'Rule' }, { key: 'when', label: 'When' }, { key: 'what', label: 'What is wrong' },
                  { key: 'state', label: 'Status', render: () => <Badge tone="warn">With the reviewer</Badge> },
                  { key: 'act', label: '', noSort: true, className: 'actions', render: (i) => <span className="n-row nowrap end"><Button size="sm">{i.main}</Button>
                    <Menu label="More for this item" items={[{ label: 'Fixed', onSelect: () => {} }, { label: 'Not an error…', onSelect: () => {} }, { label: 'Add a note…', onSelect: () => {} }]} /></span> }]} />
            ) : null)} />
        </Card>
      </Section>

      <Section title="Day grid: a period read day by day" id="s-daygrid">
        <p className="n-sub n-m0">A time card’s fortnight laid out as Fingercheck lays it out: a column per day, labelled rows in groups, the labels still while the days move sideways. In-punches in the ok colour, out-punches in the info colour; a cell that opens its detail is underlined. It opens in a full-width drawer (<code>wide=&quot;full&quot;</code>).</p>
        <DayGrid caption="An invented time card"
          days={[{ key: 'thu', label: 'Thu, Nov 12' }, { key: 'fri', label: 'Fri, Nov 13' }, { key: 'sat', label: 'Sat, Nov 14' }, { key: 'mon', label: 'Mon, Nov 16', today: true }]}
          rows={[
            { key: 'in', label: 'In', tone: (d) => (d === 'sat' ? undefined : 'in'),
              cell: (d) => ({ thu: '8:06 AM', fri: '8:01 AM', mon: '8:00 AM' } as Record<string, string>)[d] && <DayCell label="The in punch" onClick={() => {}}>{({ thu: '8:06 AM', fri: '8:01 AM', mon: '8:00 AM' } as Record<string, string>)[d]}</DayCell> },
            { key: 'out', label: 'Out', tone: (d) => (d === 'mon' ? 'warn' : d === 'sat' ? undefined : 'out'),
              cell: (d) => (d === 'mon' ? 'Missing' : d === 'sat' ? null : <DayCell label="The out punch" edited={d === 'thu'} onClick={() => {}}>5:00 PM</DayCell>) },
            { key: 'g1', group: 'Total time' },
            { key: 'work', label: 'Work time', cell: (d) => ({ thu: '8.90', fri: '8.98' } as Record<string, string>)[d] },
            { key: 'sched', label: 'Scheduled time', cell: (d) => (d === 'sat' ? null : <DayCell label="The schedule" onClick={() => {}}>9.00</DayCell>) },
            { key: 'err', label: 'Punch errors', cell: (d) => (d === 'mon' ? <DayCell warn label="The day’s exceptions" onClick={() => {}}>Missing punch</DayCell> : null) },
            { key: 'g2', group: 'Accumulated hours' },
            { key: 'hours', label: 'Total hours', cell: (d) => (d === 'fri' ? <DayStack><span>7.98</span><span className="n-sub">Sick 2.00</span></DayStack> : d === 'thu' ? '7.90' : null) },
          ]} />
      </Section>

      <Section title="Calendar: a week by the hour, a month by the day" id="s-calendar">
        <p className="n-sub n-m0">A week as a desk calendar reads it (<code>TimeGrid</code>): the days side by side, the hours down the side, each event a block as long as it lasts, events at the same time sharing the day. A category colour for each person, grey for events that aren’t ours, green dashed for free time, all-day events in a strip above. The month (<code>MonthGrid</code>) is a square per day, its first few events and how many more.</p>
        <TimeGrid caption="An invented week of showings" from={9 * 60} to={14 * 60}
          days={[{ key: 'a', label: 'Mon, Nov 16', today: true }, { key: 'b', label: 'Tue, Nov 17' }, { key: 'c', label: 'Wed, Nov 18' }]}
          now={{ day: 'a', minute: 11 * 60 + 20 }}
          allDay={[{ id: 'off', day: 'c', title: 'Office closed at noon', label: 'Office closed at noon, all day', tone: 'quiet' }]}
          events={[
            { id: '1', day: 'a', start: 10 * 60, end: 10 * 60 + 45, title: 'Pat Renter', sub: '10:00 AM\nSam', label: 'Pat Renter with Sam at 10:00 AM', tone: 'info', href: '#s-calendar' },
            { id: '2', day: 'a', start: 10 * 60 + 30, end: 11 * 60, title: 'Lee Tenant', sub: '10:30 AM\nAna', label: 'Lee Tenant with Ana at 10:30 AM', tone: 'plum', href: '#s-calendar' },
            { id: '3', day: 'b', start: 12 * 60, end: 13 * 60, title: 'Team meeting', sub: '12:00 PM\nEveryone', label: 'Team meeting at noon', tone: 'quiet' },
            { id: '4', day: 'b', start: 9 * 60 + 30, end: 11 * 60 + 30, title: 'Sam free', sub: '9:30 AM to 11:30 AM', label: 'Sam is free', tone: 'free' },
            { id: '5', day: 'c', start: 9 * 60 + 15, end: 9 * 60 + 45, title: 'Kim Mover', sub: '9:15 AM\nDidn’t come', label: 'Kim Mover did not come', tone: 'warn', struck: true },
          ]} />
        <MonthGrid caption="An invented month" max={2}
          days={Array.from({ length: 7 }, (_, i) => ({ key: String(i), label: 28 + i > 30 ? i - 2 : 28 + i, muted: i < 3, today: i === 4 }))}
          itemsFor={(d) => (d === '4' ? [{ id: 'x', title: '10:00 AM Pat Renter', label: 'Pat Renter', tone: 'info' }, { id: 'y', title: '11:00 AM Lee Tenant', label: 'Lee Tenant', tone: 'plum' }, { id: 'z', title: '1:00 PM Kim Mover', label: 'Kim Mover', tone: 'teal' }]
            : d === '5' ? [{ id: 'w', title: 'Team meeting', label: 'Team meeting', tone: 'quiet' }] : [])} />
      </Section>

      <Section title="Phone pages for the field: one question per screen" id="s-fieldkit">
        <FieldKitDemo />
      </Section>

      <Section title="Drawer and confirmation" id="s-dialogs">
        <div className="n-row">
          <Button onClick={() => setDrawer(true)}>Open a drawer</Button>
          <Button variant="quiet-danger" onClick={() => setConfirm(true)}>Ask to confirm</Button>
        </div>
        {drawer && (
          <Drawer title="Cancel UMB-100417" context="Umbrella&nbsp;· Liberty Shield&nbsp;· Maple Court" steps={['The details', 'Review what posts, then confirm']} at={0}
            onClose={() => setDrawer(false)} note="You can undo this from Activity."
            footer={<><Button onClick={() => setDrawer(false)}>Keep the policy</Button><Button variant="danger">Cancel and write off <span className="n-amount">$3,376.99</span></Button></>}>
            <p className="n-m0">The refund decides the write-off. Months after the cancellation come off in full; the cancellation month takes the difference.</p>
            <div className="n-form-grid">
              <Field label="Cancellation date" htmlFor="dd-1"><input id="dd-1" className="n-input" type="date" /></Field>
              <Field label="Refund received" htmlFor="dd-2" optional><input id="dd-2" className="n-input money" placeholder="0.00" /></Field>
            </div>
          </Drawer>
        )}
        {confirm && (
          <Confirm title="Delete this renewal?" danger typeToConfirm="DELETE" confirmLabel="Delete" onConfirm={() => setConfirm(false)} onClose={() => setConfirm(false)}>
            <p className="n-m0">It goes with every quote and note. Only for one opened by mistake; for a real renewal, cancel it instead.</p>
          </Confirm>
        )}
      </Section>
      <Section title="Freshness, bars and the save bar" id="s-compliance-additions">
        <div className="n-grid c2">
          <Card><CardBody>
            <Freshness line="Rent Manager and AppWork last read Nov 16, 6:03 AM (morning read)"
              result={{ ok: true, text: 'Refresh worked at 9:14 AM. Read again\u00a0· 27 move-outs, 994 work orders.' }}
              action={<Button size="sm"><Icon name="refresh" size={14} />Refresh now</Button>} />
          </CardBody></Card>
          <Card><CardBody>
            <BarList label="Why they left (invented)" onPick={() => {}} picked="eviction" items={[
              { key: 'notice', label: 'Gave notice, no reason given', n: 5 },
              { key: 'eviction', label: 'Eviction', n: 2, tone: 'rose' },
              { key: 'conditions', label: 'Unit or building conditions', n: 1, tone: 'slate' },
              { key: 'oct', label: 'Oct 2026, split', n: 7, parts: [{ n: 1, tone: 'rose' }, { n: 6, tone: 'ink' }], note: '1 eviction' },
            ]} />
          </CardBody></Card>
        </div>
        <SaveBar onSave={() => {}} onUndo={() => {}} />
      </Section>
      <Section title="Signed-out door" id="s-signed-out">
        {/* The door's own parts; the whole frame (AuthLayout) is the sign-in page itself. */}
        <div className="n-grid c2">
          <Card><CardBody>
            <div className="n-auth-card">
              <PasswordField label="Password" value={doorPw} onChange={setDoorPw} autoComplete="off" />
              <p className="n-auth-aside end"><a href="#s-signed-out">Forgot your password?</a></p>
              <Button variant="primary" size="lg" block>Sign in</Button>
              <p className="n-auth-aside">Forgot the password you chose? <a href="#s-signed-out">Reset it</a></p>
            </div>
          </CardBody></Card>
          <Card>
            <CardHead title="What the door is made of" level={3} />
            <CardBody>
              <ul className="n-bullets">
                <li><code>.n-auth-aside</code>: a quiet line of links under the form, each a 44px target; <code>end</code> for one under a field.</li>
                <li>Show/Hide fills the 44px field inside the door.</li>
                <li>While a page is still checking, the heading stays and <code>Skeleton</code> holds the form&rsquo;s place:</li>
              </ul>
              <Skeleton lines={2} />
            </CardBody>
          </Card>
        </div>
      </Section>
      <Section title="Shell and frames" id="s-shell">
        <p className="n-sub n-m0">The parts every page shares: where you are, sections with their own address, toasts, a short question, a server-drawn table, loading, and the two frames a page can bring of its own.</p>
        <div className="n-grid c2">
          <Card><CardHead title="Crumbs and section links" sub="Crumbs lead back up; TabLinks switch sections that have their own address." /><CardBody>
            <div className="n-stack">
              <Crumbs label="Example breadcrumb" items={[{ label: 'Policies', href: '/design' }, { label: 'UMB-100417' }]} />
              <Crumbs label="Example breadcrumb with a way back" items={[{ label: 'Pay runs', href: '/design' }, { label: 'Time-card review' }]}
                back={{ label: 'Back to Step 2 of the run', href: '/design#s-shell' }} />
              <TabLinks label="Policy sections" current="/design" items={[{ href: '/design', label: 'Overview' }, { href: '/design#s-shell', label: 'Schedule', count: 12 }, { href: '/design#s-shell-b', label: 'Notices', count: 1 }]} />
            </div>
          </CardBody></Card>
          <Card><CardHead title="Toasts, a short question, a hidden figure" sub="A toast says what just happened; a Dialog asks before anything else." /><CardBody>
            <div className="n-stack">
              <div className="n-row">
                <Button onClick={() => toast('Saved. The policy is live.')}>Show a toast</Button>
                <Button onClick={() => toast('That did not save: the date is before the policy starts.', false)}>Show a failure</Button>
                <Button onClick={() => setShellDialog(true)}>Ask a short question</Button>
              </div>
              <div className="n-sub">A figure this person is not given: <Hidden /></div>
            </div>
          </CardBody></Card>
        </div>
        {shellDialog && (
          <Dialog title="Leave this run open?" onClose={() => setShellDialog(false)}
            footer={<><Button onClick={() => setShellDialog(false)}>Keep working</Button><Button variant="primary" onClick={() => setShellDialog(false)}>Leave it open</Button></>}>
            <p className="n-m0">Nothing is lost: the run stays where it is and picks up from this step.</p>
          </Dialog>
        )}
        <Card clip>
          <CardHead title="A table drawn on the server" sub="ServerTable: each row carries what it shows and what it sorts on; everything else is DataTable." />
          <ServerTable stickyKey="design.server" rows={BILLS.map((b) => ({ id: b.id, bill: b.bill, location: b.location, total: b.total }))}
            columns={[{ key: 'bill', label: 'Bill' }, { key: 'location', label: 'Location' }, { key: 'total', label: 'Total', kind: 'money', total: 'sum' }]}
            totalsLabel="Total" />
        </Card>
        <Card><CardHead title="A page loading" sub="What any page shows the moment its link is clicked (app/loading.tsx)." /><CardBody>
          <div className="n-specimen short" inert><SkeletonPage title="Loading the page…" kind="list" /></div>
        </CardBody></Card>
        <div className="n-grid auto wide">
          <Card><CardHead title="Signed-out frame" sub="AuthLayout: the place on paper, the one form on white. AuthNote under a form." /><CardBody>
            <div className="n-specimen" inert>
              <AuthLayout specimen>
                <div className="n-auth-intro"><p className="n-h1 n-m0">Sign in</p><p>Use your Nova email.</p></div>
                <Field label="Email" htmlFor="ds-email"><input id="ds-email" className="n-input" placeholder="you@novamanagement.com" /></Field>
                <Button variant="primary" block>Sign in</Button>
                <AuthNote>Only people Nova has invited can sign in.</AuthNote>
              </AuthLayout>
            </div>
          </CardBody></Card>
          <Card><CardHead title="Standalone frame" sub="Standalone: Nova's header, then the page (the approval link, shared reports)." /><CardBody>
            <div className="n-specimen" inert>
              <Standalone label="Payroll approval" specimen>
                <div className="n-stack tight"><p className="n-h1 n-m0">November pay run</p><p className="n-sub n-m0">Check the figures, then approve.</p></div>
              </Standalone>
            </div>
          </CardBody></Card>
        </div>
      </Section>
      <Section title="Text buttons, row buttons and four across" id="s-textbutton">
        <div className="n-grid c2">
          <Card><CardBody>
            <p className="n-m0">Adjuster confirmed coverage and asked for the plumber&rsquo;s invoice.</p>
            <div className="n-row">
              <TextButton>Edit</TextButton><TextButton>Attach a file</TextButton><TextButton size="sm" arrow>Open the letter</TextButton>
            </div>
            <div className="n-row tight"><Badge tone="warn" className="wrap">premium breakdown per property</Badge><Badge tone="warn">pay type</Badge></div>
            <div className="n-meter gold" role="img" aria-label="40% of the largest"><span className="n-meter-fill" style={{ '--w': '40%' } as React.CSSProperties} /></div>
          </CardBody></Card>
          <Card clip>
            <CardHead title="Documents" sub="2 attached" />
            <ul className="n-linklist">
              <li className="n-row between"><RowButton>Estimate from Hillside Plumbing.pdf</RowButton><span className="n-pad-r"><TextButton size="sm">Remove</TextButton></span></li>
              <li><RowButton>Denial letter, Oct 2026.pdf</RowButton></li>
            </ul>
          </Card>
        </div>
        <div className="n-grid c2 n-four">
          {([['By carrier', 'Liberty Shield', 223985, 'Northstar', 146691], ['By brokerage', 'Coastal Risk', 241210, 'Shoreline', 129466],
            ['By broker', 'D. Hale', 198400, 'P. Moreno', 172276], ['Per unit', 'Maple Court', 1840, 'Elm Ridge', 1612]] as const).map(([t, a, x, b, y]) => (
            <Card key={t}><CardHead title={t} sub="Two across on a desk, four from 2200px" /><CardBody>
              <RankList title={t} data={[{ label: a, value: x }, { label: b, value: y }]} />
            </CardBody></Card>
          ))}
        </div>
        <Card><CardBody><div className="n-stack tight">
          <p>An action that reads as a link: <TextButton>Show 6 actions and 57 fields</TextButton></p>
          <p><TextButton small>Follow template</TextButton>&nbsp;· <TextButton arrow>Open the history</TextButton>&nbsp;· <TextButton disabled>Not now</TextButton></p>
        </div></CardBody></Card>
      </Section>
      <Section title="Record beside its register: the strip, and columns that fit" id="s-coll-audit">
        <p className="n-sub">When the record has too little room for its side column beside it, Needs attention runs across the top and the actions sit in one row, each set with its name in front. Under the step in hand, the cards sit two across once the record&rsquo;s own column is wide enough.</p>
        <div className="n-beside strip" data-reg="closed">
          <div />
          <div className="n-detail">
            <div className="n-detail-main"><div className="n-fit"><div className="n-fit-cols">
              <Card className="n-span"><CardHead title="Print, sign and send to the marshal" /><CardBody><p className="n-sub">The step in hand spans the row.</p></CardBody></Card>
              <Card><CardHead title="The case journey" /><CardBody><p className="n-sub">Beside the history on a wide record.</p></CardBody></Card>
              <Card><CardHead title="Activity" /><CardBody><Timeline items={[{ when: 'Nov 2', what: 'Court date recorded' }]} /></CardBody></Card>
            </div></div></div>
            <div className="n-detail-side">
              <Attention items={[{ title: 'Late: follow up on the judgment', line: 'Due Nov 10, 2026, 6 days ago.' }]} />
              <Card><CardHead title="Actions" /><div className="n-actions-list">
                <Button block>Read Rent Manager now</Button>
                <span className="n-sub">Reads the balance and payments; changes nothing there.</span>
                <span className="n-actions-set"><span className="n-actions-group">Change course</span><Button block>Hold until a date…</Button><Button block variant="quiet-danger">Close the case…</Button></span>
              </div></Card>
            </div>
          </div>
        </div>
      </Section>
      <Section title="Chips" id="s-chips">
        <p className="n-sub n-m0">A filter in force or a picked value, with a × to remove it; without one it is read only. On a touch screen the × is a full 44px target.</p>
        <Card><CardBody>
          <div className="n-chips">
            <Chip removeLabel="Stop leaving out Nova Realty office" onRemove={() => undefined}>Nova Realty office&nbsp;· Nova South</Chip>
            <Chip onRemove={() => {}} removeLabel="Show every move-out">Needs action</Chip>
            <Chip onRemove={() => {}} removeLabel="Put Sam Rivera back in the ranking">Sam Rivera</Chip>
            <Chip>Read only</Chip>
          </div>
        </CardBody></Card>
      </Section>
      <Section title="A list of settings, one column" id="s-setlist">
        <Card>
          <CardHead title="Jobs" sub="A list of settings is one column at every width: a column of levels is scanned to spot the one that differs." />
          <CardBody>
            {['Exception reviewer', 'Run preparer', 'Approver', 'Overseer'].map((j) => (
              <SettingRow key={j} title={j} hint="Who does this step; screens and emails name the job."
                control={<select className="n-select" aria-label={j} defaultValue=""><option value="">Nobody</option><option>An invented person</option></select>} />
            ))}
            <SettingRow title="Pay runs" hint="Each run: time cards, pay, owner bills, tubs, approval and posting."
              more={<Disclosure summary="Fine-tune"><p className="n-sub">The page&rsquo;s parts and actions, folded until wanted.</p></Disclosure>} />
          </CardBody>
        </Card>
      </Section>
      <Section title="A tall card in a side-by-side form" id="s-tall">
        <div className="n-form-page n-form-cols">
          <Card><CardHead title="Your details" sub="A short card" /><CardBody>Name and email.</CardBody></Card>
          <Card className="n-tall"><CardHead title="Change your password" sub="The tall card takes two rows from 1600px" />
            <CardBody><div className="n-stack"><Field label="Current password" htmlFor="g-tall-1"><input id="g-tall-1" className="n-input" type="password" /></Field>
              <Field label="New password" htmlFor="g-tall-2"><input id="g-tall-2" className="n-input" type="password" /></Field>
              <Field label="Confirm new password" htmlFor="g-tall-3"><input id="g-tall-3" className="n-input" type="password" /></Field></div></CardBody></Card>
          <Card><CardHead title="Signing in" sub="Sits under the first card, not below a gap" /><CardBody>A short note.</CardBody></Card>
        </div>
      </Section>
      <Section title="A long tick list in columns" id="s-checkcols">
        <Card><CardBody><fieldset className="n-fieldset n-stack tight">
          <legend className="n-strong">Single properties</legend>
          <div className="n-checkcols">
            {['10 Elm Street', '12 Oak Avenue', '14-16 Pine Road', '20 Cedar Lane', '22 Birch Court', '31 Maple Drive', '40 Walnut Place', '45 Ash Row', '50 Spruce Way', '61 Willow Street'].map((n) => (
              <label key={n} className="n-check"><input type="checkbox" />{n}</label>
            ))}
          </div>
        </fieldset></CardBody></Card>
      </Section>
    </Page>
  );
}

/** The date picker's example: weekdays of November 2026 and the last day of October. */
function GalleryDatePicker() {
  const days = ['2026-10-30', ...Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
    .filter((d) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w !== 0 && w !== 6; })];
  const [day, setDay] = useState('2026-11-18');
  return <div className="n-btn-group"><DatePicker label="Day to show (example)" value={day} available={days} onChange={setDay} note="Only weekdays can be picked." /></div>;
}

/* Invented units and words: the field kit as the Inventory phone pages use it. */
const DEMO_UNITS = [{ id: 'u1', name: '12-A04', where: '12 Orchard Lane, Apt A04' }, { id: 'u2', name: '12-B11', where: '12 Orchard Lane, Apt B11' },
  { id: 'u3', name: '40-C02', where: '40 Maple Court, Apt C02' }];
function FieldKitDemo() {
  const [pick, setPick] = useState<string | null>(null);
  const [qty, setQty] = useState(4);
  const [done, setDone] = useState(false);
  const [unit, setUnit] = useState<string | null>(null);
  return (
    <div className="n-stack">
      <p className="n-muted">Big choices (one answer per press), a count with − and +, the camera, a unit by its shorthand, and the done screen.</p>
      <BigChoices label="What did you do?" value={pick} onPick={setPick} items={[
        { key: 'took', label: 'I took flooring, locks or detectors', tone: 'main' },
        { key: 'appl', label: 'Appliance', line: 'Take a picture of its sticker' },
        { key: 'mine', label: 'What I did' },
      ]} />
      <QtyStepper label="How many?" value={qty} onChange={setQty} unit="cases" less="One less" more="One more" />
      <PhotoField label="Take a picture" again="Take another picture" line="A picture of the work, so the office can see it." onPhoto={() => {}} />
      <UnitPicker label="Which unit?" placeholder="Type the unit, like 12-A04" recentLabel="Units you used lately" empty="No unit matches."
        recent={DEMO_UNITS.slice(0, 2)} onSearch={async (t) => DEMO_UNITS.filter((u) => u.name.toLowerCase().includes(t.toLowerCase()))}
        onPick={(u) => setUnit(u.name)} />
      {unit && <p>Picked {unit}</p>}
      <div><Button onClick={() => setDone(true)}>Show the done screen</Button></div>
      {done && <DoneMark title="Saved. Thank you." onDone={() => setDone(false)} />}
    </div>
  );
}
