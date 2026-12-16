'use client';

/**
 * Insurance › Setup, one page in sections (owner, Nov 26 2026), as Payroll's and Collections' are:
 * the list of sections beside it, each section with its own Add. A section shows only to someone
 * who may see its part; each list's rules are its own, as they were on Lists, Renewals and
 * Recommendations.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Badge, Button, Card, DataTable, DL, Field, PageSection, SetupCard, SetupPage, orNotSet, type SectionGroup } from '@/components/ui';
import { useCan } from '@/components/Session';
import { useRun } from '@/lib/useRun';
import { saveRecSettings } from '@/lib/actions';
import { readRentManagerNow, applyRentManagerDetails, markMatchingReviewed } from '@/lib/insurance-setup-actions';
import type { DetailsChange } from '@/lib/property-links';
import ManageLists, { ADD_LABEL } from './ManageLists';
import PropertyManager from './PropertyManager';
import GroupManager from './GroupManager';
import StandardsView from '../renewals/StandardsView';
import LearningView from '../renewals/LearningView';
import RemindersPanel from '../renewals/RemindersPanel';

const LISTS = [
  { key: 'carriers', label: 'Carriers' },
  { key: 'brokerages', label: 'Brokerages' },
  { key: 'broker_contacts', label: 'Broker contacts' },
  { key: 'finance_companies', label: 'Finance companies' },
  { key: 'policy_types', label: 'Policy types' },
  { key: 'gl_accounts', label: 'Chart of accounts' },
] as const;

export default function SetupView(p: any) {
  const { properties, buildings, groups, entities, listsData, glAccounts, settings, rawSettings, runs, upcoming,
    policyTypes, standards, exclusions, sublimits, recSettings, rmChanges, rmError, learning = null, locations = [] } = p;
  const seesLists = useCan('insurance.lists');
  const seesStandards = useCan('insurance.renewals.standards');
  const seesReminders = useCan('insurance.renewals.reminders');
  const seesRecs = useCan('insurance.recommendations.settings');
  // Who may add follows each list's own rule, as on Lists: properties, entities and accounts are shared.
  const canShared = useCan('insurance.lists.properties', 'edit');
  const canLists = useCan('insurance.lists', 'edit');
  const canProps = useCan('insurance.lists.properties', 'edit');
  // Someone who may change nothing here sees one line saying so (each section's own rule, as its part checks).
  const canEditAny = [useCan('insurance.lists', 'edit'), useCan('insurance.lists.properties', 'edit'), useCan('insurance.lists.types', 'edit'),
    useCan('insurance.renewals.standards', 'edit'), useCan('insurance.renewals.reminders', 'edit'), useCan('insurance.recommendations.settings', 'edit')].some(Boolean);
  const [adding, setAdding] = useState<Record<string, number>>({});
  const add = (k: string) => setAdding((m) => ({ ...m, [k]: (m[k] ?? 0) + 1 }));
  const count = (k: string) => (listsData[k] ?? []).filter((r: any) => r.active !== false).length;
  const addButton = (k: string, label: string, may: boolean) => (may
    ? <Button size="sm" onClick={() => add(k)}>{label}</Button> : null);

  const pending = (rmChanges as DetailsChange[]).filter((c) => !c.reviewed);

  const groupsNav: SectionGroup[] = [
    { title: 'Properties', items: seesLists ? [
      { id: 'properties', label: 'Properties', count: properties.filter((x: any) => x.active).length },
      ...(pending.length || rmError ? [{ id: 'from-rent-manager', label: 'From Rent Manager', count: pending.length || null }] : []),
      { id: 'groups', label: 'Groups', count: groups.length },
      { id: 'entities', label: 'Entities', count: count('entities') },
    ] : [] },
    { title: 'Policies', items: seesLists ? LISTS.map((l) => ({ id: l.key.replace('_', '-'), label: l.label, count: count(l.key) })) : [] },
    { title: 'Renewals', items: [
      ...(seesStandards ? [{ id: 'standards', label: 'Our standards' }, { id: 'learning', label: 'What our renewals show' }] : []),
      ...(seesReminders ? [{ id: 'reminders', label: 'Reminders and the AI budget' }] : []),
    ] },
    { title: 'Recommendations', items: seesRecs ? [{ id: 'recommendations', label: 'Who new ones go to' }] : [] },
  ];

  return (
    <SetupPage module="Insurance" href="/insurance" groups={groupsNav} canEditAny={canEditAny}
      lede="Every insurance setting and list on one page: properties and what Rent Manager says of them, the carriers and brokers policies point at, our standards and reminders for renewals, and who new recommendations go to.">
        {seesLists && (
          <PageSection id="properties" title="Properties" actions={addButton('properties', 'Add a part', canShared)}>
            <PropertyManager key={properties.length} properties={properties} entities={entities} buildings={buildings} locations={locations}
              adding={adding.properties} headless />
          </PageSection>
        )}
        {seesLists && (pending.length > 0 || rmError) && (
          <PageSection id="from-rent-manager" title="Owner and units from Rent Manager"
            sub="Each property’s owning entity is its Billing Name 1 in Rent Manager, or its owner when that is Nova’s own management company, and its unit count is Rent Manager’s. Check these once; from then on the morning read keeps them in step. Policy lines already written keep their entity.">
            <RmReview changes={pending} error={rmError} canApply={canProps} />
          </PageSection>
        )}
        {seesLists && (
          <PageSection id="groups" title="Groups" actions={addButton('groups', 'Add a group', canLists)}>
            <GroupManager key={groups.length} groups={groups} properties={properties} adding={adding.groups} headless />
          </PageSection>
        )}
        {seesLists && (
          <PageSection id="entities" title="Entities" actions={addButton('entities', ADD_LABEL.entities, canShared)}>
            <ManageLists table="entities" data={listsData} brokerages={listsData.brokerages} glAccounts={glAccounts}
              adding={adding.entities} headless />
          </PageSection>
        )}
        {seesLists && LISTS.map((l) => (
          <PageSection key={l.key} id={l.key.replace('_', '-')} title={l.label}
            actions={addButton(l.key, ADD_LABEL[l.key], l.key === 'gl_accounts' ? canShared : canLists)}>
            <ManageLists table={l.key as any} data={listsData} brokerages={listsData.brokerages} glAccounts={glAccounts}
              adding={adding[l.key]} headless />
          </PageSection>
        ))}
        {seesStandards && (
          <PageSection id="standards" title="Our standards"
            sub="What every quote is held to, by kind of policy: what we require, the exclusions we never accept, and the sub-limits we ask for.">
            <StandardsView settings={settings} policyTypes={policyTypes} standards={standards}
              exclusions={exclusions} sublimits={sublimits} />
          </PageSection>
        )}
        {seesStandards && (
          <PageSection id="learning" title="What our renewals show"
            sub="How we actually choose and what we actually accept, read from every renewal recorded here, and what that says to change on Our standards. Nothing changes until you apply it.">
            <LearningView learning={learning} />
          </PageSection>
        )}
        {seesReminders && (
          <PageSection id="reminders" title="Reminders and the AI budget"
            sub="When a renewal opens and who is reminded, the switching bar, the notice reminders, and what reading quotes may spend.">
            <RemindersPanel settings={settings} rawSettings={rawSettings} runs={runs} upcoming={upcoming} />
          </PageSection>
        )}
        {seesRecs && (
          <PageSection id="recommendations" title="Who new recommendations go to">
            <RecDefault settings={recSettings} />
          </PageSection>
        )}
    </SetupPage>
  );
}

/** Rent Manager's owner and unit count beside the portal's, for the first review. */
function RmReview({ changes, error, canApply }: { changes: DetailsChange[]; error: string | null; canApply: boolean }) {
  const { run, busy } = useRun();
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>(changes.map((c) => c.id));
  const toggle = (id: string) => setPicked((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  return (
    <Card clip>
      {error && <div className="n-card-body"><Alert tone="stop" title={error} /></div>}
      <DataTable caption="Owner and units from Rent Manager" rows={changes} rowKey={(c) => c.id} defaultSort={null}
        columns={[
          ...(canApply ? [{ key: 'pick', label: 'Take it', noSort: true, render: (c: DetailsChange) => (
            <input type="checkbox" aria-label={`Take Rent Manager’s details for ${c.name}`} checked={picked.includes(c.id)}
              onChange={() => toggle(c.id)} />) }] : []),
          { key: 'name', label: 'Property' },
          { key: 'entity', label: 'Owning entity', noSort: true, render: (c: DetailsChange) => (c.entity
            ? <>{c.entity.from ?? <span className="n-muted">None</span>} → <strong>{c.entity.to}</strong></>
            : <span className="n-muted">Same</span>) },
          { key: 'units', label: 'Units', noSort: true, render: (c: DetailsChange) => (c.units
            ? <>{c.units.from ?? <span className="n-muted">None</span>} → <strong>{c.units.to}</strong></>
            : <span className="n-muted">Same</span>) },
        ]}
        empty={<div className="n-card-body"><p className="n-sub">Nothing differs from Rent Manager.</p></div>} />
      {canApply && (
        <div className="n-card-foot n-row between">
          <Button size="sm" disabled={busy} onClick={async () => { const r = await run(() => readRentManagerNow()); if (r.ok) router.refresh(); }}>
            Read Rent Manager again</Button>
          <span className="n-row">
            <Button size="sm" disabled={busy} onClick={async () => { const r = await run(() => markMatchingReviewed()); if (r.ok) router.refresh(); }}>
              Keep the matching ones in step</Button>
            <Button variant="primary" size="sm" disabled={busy || !picked.length}
              onClick={async () => { const r = await run(() => applyRentManagerDetails(picked)); if (r.ok) router.refresh(); }}>
              Take {picked.length} from Rent Manager</Button>
          </span>
        </div>
      )}
      {!changes.length && !error && <div className="n-card-body"><Badge tone="ok">Up to date</Badge></div>}
    </Card>
  );
}

/** Who new recommendations are assigned to unless someone else is picked (was on Recommendations). A Setup card. */
function RecDefault({ settings }: { settings: any }) {
  const canEdit = useCan('insurance.recommendations.settings', 'edit');
  const saved = settings?.default_assignee ?? '';
  const [who, setWho] = useState(saved);
  const save = () => { const fd = new FormData(); fd.set('default_assignee', who); return saveRecSettings(fd); };
  return (
    <SetupCard id="recommendations" title="Default person" sub="New items are assigned to them unless someone else is picked."
      canEdit={canEdit} word={saved ? 'Change' : 'Add'} dirty={who !== saved} onSave={save} onCancel={() => setWho(saved)}
      view={<DL items={[{ label: 'Default person', value: orNotSet(saved) }]} />}>
      <Field label="Default person" htmlFor="setup-default-assignee"
        hint="Items already on the register are not touched, and anything can still be reassigned one by one.">
        <input id="setup-default-assignee" className="n-input" value={who} placeholder="A name" onChange={(e) => setWho(e.target.value)} />
      </Field>
    </SetupCard>
  );
}
