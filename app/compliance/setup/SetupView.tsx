'use client';

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import ReadLine, { ReadFailed, type RunInfo } from '@/components/compliance/ReadLine';
import { saveComplianceSettings } from '@/lib/compliance-actions';
import { JOB_HOURS_CAP } from '@/lib/compliance-core';
import type { ComplianceSettings } from '@/lib/compliance-run';
import {
  Alert, Badge, Card, CardBody, CardHead, Chip, DataTable, Field, Page, PageHead, SaveBar, fmtDateTime, plural, type Column,
} from '@/components/ui';

/*
 * Compliance setup, on the form template every setup page uses: a card per subject, each rule
 * a field with a plain line on what it does, and one bar to save that appears only when
 * something changed. Only those with the Setup permission change them; everyone else sees them
 * as they stand. How AppWork's timers are counted is said here in plain words (read-only).
 */

type V = { inspect_days: number | ''; move_out_templates: number[]; open_limit: number | ''; stale_days: number | ''; min_to_rank: number | ''; exclude_techs: string[]; excluded_properties: string[] };
/** A managed Rent Manager property, for leaving its move-outs out: "location:PropertyID", its name and its location. */
export type PlacePick = { key: string; name: string; location: string };
type Run = { as_of: string; status: string; trigger: string; started_at: string; finished_at: string | null; error: string | null; counts: any };

export default function SetupView({ settings, canEdit, canRefresh, runs, techs, places, violations }: {
  settings: ComplianceSettings; canEdit: boolean; canRefresh: boolean; runs: Run[]; techs: string[]; places: PlacePick[];
  /** Violations and Section 8's own cards (components/compliance/ViolationsSetup), when the person may see them. */
  violations?: React.ReactNode;
}) {
  const { run, busy } = useRun();
  const start: V = { inspect_days: settings.inspect_days, move_out_templates: settings.move_out_templates, open_limit: settings.open_limit,
    stale_days: settings.stale_days, min_to_rank: settings.min_to_rank, exclude_techs: settings.exclude_techs, excluded_properties: settings.excluded_properties };
  const [initial, setInitial] = useState(start);
  const [v, setV] = useState(start);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = <K extends keyof V>(k: K, x: V[K]) => setV({ ...v, [k]: x });

  const num = (k: 'inspect_days' | 'open_limit' | 'stale_days' | 'min_to_rank', id: string, unit: string, min: number, max: number) => (
    <span className="n-with-unit">
      <input id={id} className="n-input" type="number" inputMode="numeric" min={min} max={max} value={String(v[k])} disabled={!canEdit}
        onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} />
      <span>{unit}</span>
    </span>
  );
  // A property left out that is no longer on the list (no longer managed, or untied) still reads by its key.
  const placeName = (k: string) => { const p = places.find((x) => x.key === k); return p ? `${p.name} · ${p.location}` : `Property ${k.split(':')[1]} · location ${k.split(':')[0]}`; };
  const templates = settings.aw_templates.filter((t) => t.active || v.move_out_templates.includes(t.id));
  const named = templates.filter((t) => /move[\s-]?out/i.test(t.name));

  const save = () => run(() => saveComplianceSettings({
    inspect_days: Number(v.inspect_days), move_out_templates: v.move_out_templates, open_limit: Number(v.open_limit),
    stale_days: Number(v.stale_days), min_to_rank: Number(v.min_to_rank), exclude_techs: v.exclude_techs, excluded_properties: v.excluded_properties,
  })).then(({ ok }) => { if (ok) setInitial(v); });

  const good = (runs.find((r) => r.status === 'done') ?? null) as RunInfo;
  const last = (runs[0] ?? null) as RunInfo;
  const runCols: Column<Run>[] = [
    { key: 'started_at', label: 'When', render: (r) => fmtDateTime(r.started_at) },
    { key: 'trigger', label: 'How', render: (r) => (r.trigger === 'schedule' ? 'Morning read' : 'Refresh') },
    { key: 'status', label: 'Result', render: (r) => <>
      <Badge tone={r.status === 'done' ? 'ok' : r.status === 'failed' ? 'stop' : 'info'}>{r.status === 'done' ? 'Worked' : r.status === 'failed' ? 'Failed' : 'Reading'}</Badge>
      {r.error && <span className="n-sub">{r.error}</span>}</> },
    { key: 'counts', label: 'What it read', sortValue: (r) => r.counts?.move_outs ?? null, render: (r) => (r.counts
      ? `${plural(r.counts.move_outs ?? 0, 'move-out')}\u00a0· ${plural(r.counts.aw_inspections ?? 0, 'inspection')}\u00a0· ${plural(r.counts.aw_orders ?? 0, 'work order')}` : 'Nothing yet') },
  ];

  return (
    <Page template="form">
      <PageHead title="Compliance setup"
        lede="The rules the move-out and technician pages work by. Changes apply as soon as they are saved; a change of template at the next read."
        actions={<ReadLine good={good} last={last} canRefresh={canRefresh} />} />
      {/* The reads listed below carry what the error said, so the line up here leaves it out. */}
      <ReadFailed good={good} last={last} detail={false} />

      {/* The four cards stand alone, so on a wide screen they sit two across rather than in one narrow column. */}
      <div className="n-form-page n-form-cols">
        {!canEdit && <div className="n-span"><Alert tone="info">You can see these rules but not change them. Ask an admin.</Alert></div>}

        <Card>
          <CardHead title="Move-out inspections" sub="Every tenant who moves out in Rent Manager should get a move-out inspection in AppWork." />
          <CardBody>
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
                          <input type="checkbox" checked={on} disabled={!canEdit}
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
                    {v.excluded_properties.map((k) => (
                      <Chip key={k} removeLabel={`Read move-outs at ${placeName(k)} again`}
                        onRemove={canEdit ? () => set('excluded_properties', v.excluded_properties.filter((x) => x !== k)) : undefined}>{placeName(k)}</Chip>
                    ))}
                    {v.excluded_properties.length === 0 && <span className="n-sub">None left out.</span>}
                  </div>
                  {canEdit && (
                    <select id="cs-leftout" className="n-select" value="" onChange={(e) => e.target.value && set('excluded_properties', [...v.excluded_properties, e.target.value])}>
                      <option value="">Leave out a property…</option>
                      {[...new Set(places.map((p) => p.location))].map((loc) => (
                        <optgroup key={loc} label={loc}>
                          {places.filter((p) => p.location === loc && !v.excluded_properties.includes(p.key)).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                        </optgroup>))}
                    </select>
                  )}
                </div>
              </Field>
            </div>
          </CardBody>
        </Card>

        {/* The tallest card takes two rows, so the short card after it fills the space beside it (CMP-20). */}
        <Card className="n-tall">
          <CardHead title="Technicians" sub="When a technician is flagged for too much open work, and who is ranked." />
          <CardBody>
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
                        onRemove={canEdit ? () => set('exclude_techs', v.exclude_techs.filter((x) => x !== n)) : undefined}>{n}</Chip>
                    ))}
                    {v.exclude_techs.length === 0 && <span className="n-sub">Nobody is left out.</span>}
                  </div>
                  {canEdit && (
                    <select id="cs-exclude" className="n-select" value="" onChange={(e) => e.target.value && set('exclude_techs', [...v.exclude_techs, e.target.value])}>
                      <option value="">Leave someone out…</option>
                      {techs.filter((t) => !v.exclude_techs.includes(t)).map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  )}
                </div>
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHead title="How AppWork’s timers are counted" sub="Fixed rules, for reading the Technicians page. Nothing to set." />
          <CardBody>
            <ul className="n-list">
              <li><span><span className="n-strong">Job took</span>: from the moment the technician presses <em>Start</em> on the job in the AppWork app
                to the moment they press <em>Complete</em>.</span></li>
              <li><span><span className="n-strong">Hours worked</span>: those times added up for every job the technician completed in the period.</span></li>
              <li><span><span className="n-strong">A timer left running</span>: a job started and completed more than {JOB_HOURS_CAP} hours apart (say, started
                one day and completed the next) was not worked straight through, so its time is not counted.</span></li>
              <li><span><span className="n-strong">No timer</span>: a job completed without pressing Start counts as a job done, with no hours.</span></li>
              <li><span><span className="n-strong">Tenant waited</span>: from the work order being created to it being completed, timer or not.</span></li>
            </ul>
          </CardBody>
        </Card>

        {violations}

        {/* The reads table needs its columns: a row of its own, not a third of one. */}
        <Card className="n-span">
          <CardHead title="Reads of Rent Manager and AppWork"
            sub="Every morning at about 6 AM the portal reads both for the day before. Refresh now, on any Compliance page, reads them again. These are the last ten." />
          <DataTable caption="The last ten reads" stickyKey="cm.setup.reads" rows={runs} rowKey={(r) => r.started_at} columns={runCols} compact
            empty={<CardBody><span className="n-sub">Nothing read yet.</span></CardBody>} />
        </Card>

        {canEdit && dirty && <SaveBar onSave={save} onUndo={() => setV(initial)} busy={busy} />}
      </div>
    </Page>
  );
}
