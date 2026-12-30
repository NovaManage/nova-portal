'use client';

import { useState } from 'react';
import ReadLine, { ReadFailed, type RunInfo } from '@/components/compliance/ReadLine';
import { saveComplianceSettings } from '@/lib/compliance-actions';
import { JOB_HOURS_CAP, checkText, type AppworkCheck } from '@/lib/compliance-core';
import type { ComplianceSettings } from '@/lib/compliance-run';
import {
  Badge, CardBody, Chip, DataTable, DL, Field, Issue, Issues, PageSection, SetupCard, SetupPage, fmtDateTime, orNotSet, plural, type Column, type SectionGroup,
} from '@/components/ui';

/*
 * Compliance setup, on the Setup page every module uses (components/ui/Setup.tsx; owner, Dec 15 2026:
 * "Make all setup pages match"): the sections on the left, a card per subject read as words until its
 * Edit is pressed, one card at a time, Cancel and Save on the card. Each card is changed by its own part
 * (lib/compliance-settings-sections.ts), as the action and the database already check; the save writes
 * only the sections the person may change. How AppWork's timers are counted is said here in plain words.
 */

type V = { inspect_days: number | ''; move_out_templates: number[]; open_limit: number | ''; stale_days: number | ''; min_to_rank: number | ''; exclude_techs: string[]; excluded_properties: string[] };
/** A managed Rent Manager property, for leaving its move-outs out: "location:PropertyID", its name and its location. */
export type PlacePick = { key: string; name: string; location: string };
type Run = { as_of: string; status: string; trigger: string; started_at: string; finished_at: string | null; error: string | null; counts: any };

export default function SetupView({ settings, can, canRefresh, runs, techs, places, violations }: {
  settings: ComplianceSettings; canRefresh: boolean; runs: Run[]; techs: string[]; places: PlacePick[];
  /** Edit on each section's part: Move-out inspection settings, Technician settings, Violations and Section 8. */
  can: { moveOuts: boolean; techs: boolean; violations: boolean };
  /** Violations and Section 8's own cards (components/compliance/ViolationsSetup), when the person may see them. */
  violations?: React.ReactNode;
}) {
  const start: V = { inspect_days: settings.inspect_days, move_out_templates: settings.move_out_templates, open_limit: settings.open_limit,
    stale_days: settings.stale_days, min_to_rank: settings.min_to_rank, exclude_techs: settings.exclude_techs, excluded_properties: settings.excluded_properties };
  const [initial, setInitial] = useState(start);
  const [v, setV] = useState(start);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = <K extends keyof V>(k: K, x: V[K]) => setV({ ...v, [k]: x });

  const num = (k: 'inspect_days' | 'open_limit' | 'stale_days' | 'min_to_rank', id: string, unit: string, min: number, max: number) => (
    <span className="n-with-unit">
      <input id={id} className="n-input" type="number" inputMode="numeric" min={min} max={max} value={String(v[k])}
        onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} />
      <span>{unit}</span>
    </span>
  );
  // A property left out that is no longer on the list (no longer managed, or untied) still reads by its key.
  const placeName = (k: string) => { const p = places.find((x) => x.key === k); return p ? `${p.name} · ${p.location}` : `Property ${k.split(':')[1]} · location ${k.split(':')[0]}`; };
  const templates = settings.aw_templates.filter((t) => t.active || v.move_out_templates.includes(t.id));
  const named = templates.filter((t) => /move[\s-]?out/i.test(t.name));

  const save = async () => {
    const r = await saveComplianceSettings({
      inspect_days: Number(v.inspect_days), move_out_templates: v.move_out_templates, open_limit: Number(v.open_limit),
      stale_days: Number(v.stale_days), min_to_rank: Number(v.min_to_rank), exclude_techs: v.exclude_techs, excluded_properties: v.excluded_properties,
    });
    if (r.ok) setInitial(v);
    return r;
  };
  const cancel = () => setV(initial);
  const ticked = templates.filter((t) => v.move_out_templates.includes(t.id));
  // The properties whose move-outs are not read, and how a card changes them (kept to one place).
  const leftOut = v.excluded_properties;
  const setLeftOut = (x: string[]) => set('excluded_properties', x);

  const good = (runs.find((r) => r.status === 'done') ?? null) as RunInfo;
  const last = (runs[0] ?? null) as RunInfo;
  // The morning read's check against AppWork, from the last read that worked (Dec 21 2026).
  const check: AppworkCheck | null = (runs.find((r) => r.status === 'done')?.counts?.aw_check ?? null) as AppworkCheck | null;
  const units = check?.board ?? null;
  const checkProblems = check ? check.mismatches.length + (check.error ? 1 : 0) + (units ? units.differences.length + (units.error ? 1 : 0) : 0) : 0;
  const runCols: Column<Run>[] = [
    { key: 'started_at', label: 'When', render: (r) => fmtDateTime(r.started_at) },
    { key: 'trigger', label: 'How', render: (r) => (r.trigger === 'schedule' ? 'Morning read' : r.trigger === 'daytime' ? 'Daytime read' : 'Refresh') },
    { key: 'status', label: 'Result', render: (r) => <>
      <Badge tone={r.status === 'done' ? 'ok' : r.status === 'failed' ? 'stop' : 'info'}>{r.status === 'done' ? 'Worked' : r.status === 'failed' ? 'Failed' : 'Reading'}</Badge>
      {r.error && <span className="n-sub">{r.error}</span>}</> },
    { key: 'counts', label: 'What it read', sortValue: (r) => r.counts?.move_outs ?? null, render: (r) => (r.counts
      ? `${plural(r.counts.move_outs ?? 0, 'move-out')}\u00a0· ${plural(r.counts.aw_inspections ?? 0, 'inspection')}\u00a0· ${plural(r.counts.aw_orders ?? 0, 'work order')}` : 'Nothing yet') },
  ];
  const groups: SectionGroup[] = [
    { title: 'Rules', items: [
      { id: 'move-outs', label: 'Move-out inspections' },
      { id: 'technicians', label: 'Technicians' },
      ...(violations ? [{ id: 'violations', label: 'Violations and Section 8' }] : []),
    ] },
    { title: 'Reads', items: [
      { id: 'appwork-check', label: 'The portal against AppWork', count: checkProblems || null },
      { id: 'reads', label: 'Rent Manager and AppWork', count: runs.length || null },
    ] },
  ];

  return (
    <SetupPage module="Compliance" href="/compliance" groups={groups} canEditAny={can.moveOuts || can.techs || can.violations}
      lede="The rules the move-out and technician pages work by. Changes apply as soon as they are saved; a change of template at the next read."
      actions={<ReadLine good={good} last={last} canRefresh={canRefresh} />}
      // The reads listed below carry what the error said, so the line up here leaves it out.
      note={<ReadFailed good={good} last={last} detail={false} />}>

      <PageSection id="move-outs" title="Move-out inspections" sub="Every tenant who moves out in Rent Manager should get a move-out inspection in AppWork.">
        <SetupCard id="move-outs" title="Which template, and how soon" sub="The AppWork template that counts as the inspection, the days allowed, and the properties left out."
          canEdit={can.moveOuts} dirty={dirty} onSave={save} onCancel={cancel}
          view={<DL items={[
            { label: 'Move-out inspection template', value: ticked.length ? ticked.map((t) => t.name).join(', ')
              : named.length ? `Any template named “Move Out” (${named.map((t) => t.name).join(', ')})` : orNotSet(null, 'None ticked and none is named “Move Out”: no move-out will find its inspection') },
            { label: 'Inspect within', value: `${plural(Number(v.inspect_days), 'day')} after the move-out` },
            { label: 'Properties left out', value: leftOut.length ? leftOut.map(placeName).join(', ') : orNotSet(null, 'None left out') },
          ]} />}>
          <div className="n-stack loose">
            <Field label="Which AppWork template is the move-out inspection"
              hint={v.move_out_templates.length ? 'A ticked template counts every template of the same name (AppWork keeps several “Move Out”).'
                : named.length ? `None ticked, so any template named “Move Out” counts (${named.map((t) => t.name).join(', ')}).`
                  : 'None ticked and none is named “Move Out”: tick the right one, or no move-out will find its inspection.'}>
              {templates.length === 0 ? <span className="n-sub">AppWork’s templates show here after the next read.</span> : (
                <div className="n-checks" role="group" aria-label="Move-out inspection templates">
                  {templates.map((t) => {
                    const on = v.move_out_templates.includes(t.id);
                    return (
                      <label key={t.id} className="n-check">
                        <input type="checkbox" checked={on}
                          onChange={() => set('move_out_templates', on ? v.move_out_templates.filter((x) => x !== t.id) : [...v.move_out_templates, t.id])} />
                        {t.name}{!t.active && <span className="n-sub"> (no longer used in AppWork)</span>}
                      </label>
                    );
                  })}
                </div>
              )}
            </Field>
            <Field label="Inspect within" htmlFor="cs-days" hint="The inspection should be completed this many days after the move-out. Later than this shows as overdue.">
              {num('inspect_days', 'cs-days', 'days after the move-out', 0, 60)}
            </Field>
            <Field label="Properties left out" htmlFor="cs-leftout" hint="Move-outs here are not read, such as the management company’s own property. Properties no longer managed are left out on their own.">
              <div className="n-stack tight">
                <div className="n-chips">
                  {leftOut.map((k) => (
                    <Chip key={k} removeLabel={`Read move-outs at ${placeName(k)} again`}
                      onRemove={() => setLeftOut(leftOut.filter((x) => x !== k))}>{placeName(k)}</Chip>
                  ))}
                  {leftOut.length === 0 && <span className="n-sub">None left out.</span>}
                </div>
                <select id="cs-leftout" className="n-select" value="" onChange={(e) => e.target.value && setLeftOut([...leftOut, e.target.value])}>
                  <option value="">Leave out a property…</option>
                  {[...new Set(places.map((p) => p.location))].map((loc) => (
                    <optgroup key={loc} label={loc}>
                      {places.filter((p) => p.location === loc && !leftOut.includes(p.key)).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                    </optgroup>))}
                </select>
              </div>
            </Field>
          </div>
        </SetupCard>
      </PageSection>

      <PageSection id="technicians" title="Technicians" sub="When a technician is flagged for too much open work, and who is ranked.">
        <SetupCard id="technicians" title="Flags and the ranking" sub="The limits that flag a technician, and who is left out of the ranking."
          canEdit={can.techs} dirty={dirty} onSave={save} onCancel={cancel}
          view={<DL items={[
            { label: 'Too many open work orders', value: `More than ${v.open_limit} open` },
            { label: 'Open too long', value: plural(Number(v.stale_days), 'day') },
            { label: 'Fewest jobs to be ranked', value: plural(Number(v.min_to_rank), 'job done', 'jobs done') },
            { label: 'Left out of the ranking', value: v.exclude_techs.length ? v.exclude_techs.join(', ') : orNotSet(null, 'Nobody is left out') },
          ]} />}>
          <div className="n-stack loose">
            <div className="n-form-grid">
              <Field label="Too many open work orders" htmlFor="cs-open" hint="Flag a technician with more open than this.">
                {num('open_limit', 'cs-open', 'open', 1, 500)}
              </Field>
              <Field label="Open too long" htmlFor="cs-stale" hint="Flag a technician with any work order open longer than this.">
                {num('stale_days', 'cs-stale', 'days', 1, 365)}
              </Field>
              <Field label="Fewest jobs to be ranked" htmlFor="cs-min" hint="With fewer jobs done in the period, a technician is listed but not ranked.">
                {num('min_to_rank', 'cs-min', 'jobs done', 1, 100)}
              </Field>
            </div>
            <Field label="Leave out of the ranking" htmlFor="cs-exclude" hint="People AppWork gives work to who are not technicians: office staff, a supervisor.">
              <div className="n-stack tight">
                <div className="n-chips">
                  {v.exclude_techs.map((n) => (
                    <Chip key={n} removeLabel={`Put ${n} back in the ranking`}
                      onRemove={() => set('exclude_techs', v.exclude_techs.filter((x) => x !== n))}>{n}</Chip>
                  ))}
                  {v.exclude_techs.length === 0 && <span className="n-sub">Nobody is left out.</span>}
                </div>
                <select id="cs-exclude" className="n-select" value="" onChange={(e) => e.target.value && set('exclude_techs', [...v.exclude_techs, e.target.value])}>
                  <option value="">Leave someone out…</option>
                  {techs.filter((t) => !v.exclude_techs.includes(t)).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </Field>
          </div>
        </SetupCard>
        {/* Fixed rules, nothing to set: a card with no button, for everyone. */}
        <SetupCard id="timers" title="How AppWork’s timers are counted" sub="Fixed rules, for reading the Technicians page. Nothing to set." canEdit>
          <ul className="n-list">
            <li><span><span className="n-strong">Job took</span>: from the moment the technician presses <em>Start</em> on the job in the AppWork app
              to the moment they press <em>Complete</em>.</span></li>
            <li><span><span className="n-strong">Hours worked</span>: those times added up for every job the technician completed in the period.</span></li>
            <li><span><span className="n-strong">A timer left running</span>: a job started and completed more than {JOB_HOURS_CAP} hours apart (say, started
              one day and completed the next) was not worked straight through, so its time is not counted.</span></li>
            <li><span><span className="n-strong">No timer</span>: a job completed without pressing Start counts as a job done, with no hours.</span></li>
            <li><span><span className="n-strong">Tenant waited</span>: from the work order being created to it being completed, timer or not.</span></li>
          </ul>
        </SetupCard>
      </PageSection>

      {violations && <PageSection id="violations" title="Violations and Section 8" sub="The morning email of cases late and due, how long items have to be fixed, and who sends the letters.">
        {violations}
      </PageSection>}

      <PageSection id="reads" title="Reads of Rent Manager and AppWork"
        sub="Every morning at about 6 AM the portal reads both for the day before, and reads them again for today at about 9:20 AM, 12:20, 3:20 and 6:20 PM. Refresh now on Today, Move-outs or Technicians reads them at once.">
        <SetupCard id="appwork-check" title="Does the portal match AppWork?"
          sub="At every read each property's work orders and move-out inspections are counted by status in AppWork and in the portal, and every make-ready unit and its tasks are compared one by one. Any difference is listed here." canEdit clip>
          <CardBody>
            {!check ? <span className="n-sub">Not checked yet: the next morning read checks every property.</span>
              : check.error ? <Issues label="The check against AppWork">
                <Issue what="The check against AppWork could not run" item={check.error} />
              </Issues>
              : !checkProblems ? <span className="n-sub">Every property matched AppWork ({plural(check.properties, 'property', 'properties')}){units ? <>, and so did every make-ready unit ({plural(units.units, 'unit')}, {plural(units.tasks, 'task')})</> : null}, {fmtDateTime(check.at)}.</span>
              : <Issues title={`${plural(checkProblems, 'difference')} from AppWork, ${fmtDateTime(check.at)}`}
                foot="Refresh now on Today, Move-outs or Technicians compares again. A difference still here after that is a fault in the portal's read: tell whoever looks after the portal.">
                {check.mismatches.map((l) => <Issue key={`${l.kind}-${l.propertyId}`} what={`${l.kind === 'orders' ? 'Work orders' : 'Move-out inspections'} don't match AppWork`}
                  item={<>{l.property}: {checkText(l)}</>} />)}
                {units?.error && <Issue what="The make-ready units could not be checked" item={units.error} />}
                {units?.differences.map((d) => <Issue key={`unit-${d.property}-${d.unit}`} what="A make-ready unit doesn't match AppWork"
                  item={<>{d.unit}{d.property ? `, ${d.property}` : ''}: {d.what}</>} />)}
              </Issues>}
            {check && !check.error && check.noOrders.length > 0 && <p className="n-sub">
              No work orders in AppWork or the portal, which is usual for a new or small property: {check.noOrders.map((p) => p.property).join(', ')}.</p>}
            {units && units.noCard.length > 0 && <p className="n-sub">
              Vacant in Rent Manager with no make-ready in AppWork, so no tasks to show: {units.noCard.join(', ')}.</p>}
          </CardBody>
        </SetupCard>
        <SetupCard id="reads" title="The last ten reads" sub="When each read ran and what it found." canEdit clip>
          <DataTable caption="The last ten reads" stickyKey="cm.setup.reads" rows={runs} rowKey={(r) => r.started_at} columns={runCols} compact
            empty={<CardBody><span className="n-sub">Nothing read yet.</span></CardBody>} />
        </SetupCard>
      </PageSection>
    </SetupPage>
  );
}
