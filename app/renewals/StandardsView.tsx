'use client';

import { Badge, Button, DataTable, DL, Drawer, Empty, Pills, fmtMoney, type Tone } from '@/components/ui';
/**
 * What Nova requires, by kind of policy.
 *
 * One list for every policy used to put assault and battery beside sewer
 * backup, and a property quote was asked about liability exclusions it could
 * never carry. Each standard, exclusion and sub-limit now names the policy
 * types it belongs to; pick a type and only its own appear — here, on the quote
 * form, and in what Claude is asked to check.
 */

import { useMemo, useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { groupTypes, CATEGORY_SHORT } from '@/lib/format';
import { orderedBands, bandLabel, appliesTo, SEVERITY_LABEL, type Settings } from '@/lib/renewal';
import { saveExclusion, saveSublimit, saveStandard, retireStandard } from '@/lib/actions';
import { STANCE_CHIP, STANCE_LABEL } from './shared';

/* The stance chips (lib words: stop, warn, ok, mute) as badge tones. */
const STANCE_TONE: Record<string, Tone> = Object.fromEntries(Object.entries(STANCE_CHIP).map(([k, v]) => [k, (v === 'mute' ? 'neutral' : v) as Tone]));

type Kind = 'standard' | 'exclusion' | 'sublimit';
const TABLE: Record<Kind, 'coverage_standards' | 'exclusions' | 'sublimits'> = {
  standard: 'coverage_standards', exclusion: 'exclusions', sublimit: 'sublimits',
};

export default function StandardsView({ settings, policyTypes, standards, exclusions, sublimits }: {
  settings: Settings; policyTypes: any[]; standards: any[]; exclusions: any[]; sublimits: any[];
}) {
  // Our standards is Renewals' own part (owner, Nov 2026), not Lists'.
  const canEdit = useCan('insurance.renewals.standards', 'edit');
  const { run, busy } = useRun();
  const counted = useMemo(() => policyTypes.map((t) => ({
    ...t,
    n: [...standards, ...exclusions, ...sublimits]
      .filter((r) => (r.policy_type_ids ?? []).includes(t.id)).length,
  })), [policyTypes, standards, exclusions, sublimits]);
  const [typeId, setTypeId] = useState<string>(
    () => counted.find((t) => t.n > 0)?.id ?? policyTypes[0]?.id ?? '');
  const [dlg, setDlg] = useState<null | { kind: Kind; row?: any }>(null);
  const type = policyTypes.find((t) => t.id === typeId);

  const mine = <T extends { policy_type_ids?: string[] }>(rows: T[]) =>
    rows.filter((r) => (r.policy_type_ids ?? []).length === 0 || appliesTo(r, typeId));
  const myStandards = mine(standards);
  const myExclusions = mine(exclusions);
  const mySublimits = mine(sublimits);

  const typeNames = (ids: string[]) => !ids?.length ? 'every policy type'
    : ids.map((id) => policyTypes.find((t) => t.id === id)?.code).filter(Boolean).join(', ');

  const ADD: Record<string, string> = { standard: 'Add a standard', exclusion: 'Add an exclusion', sublimit: 'Add a sub-limit' };
  const edit = (kind: Kind, row?: any) => canEdit && (
    <Button size="sm" onClick={() => setDlg({ kind, row })}>{row ? 'Edit' : ADD[kind] ?? 'Add'}</Button>
  );

  return (
    <>
      <div className="n-card">
        <div className="n-card-head"><h2>Which kind of policy</h2></div>
        <div className="n-card-body">
          <div className="n-stack tight">
          {groupTypes(counted).map((g) => (
            <div key={g.category} className="n-row">
              <span className="n-label">{CATEGORY_SHORT[g.category]}</span>
              <Pills label={`${CATEGORY_SHORT[g.category]} policy types`} value={typeId} onChange={(k) => setTypeId(k)}
                items={g.types.map((t: any) => ({ key: t.id, label: t.name, count: t.n || null }))} />
            </div>
          ))}
          </div>
          <p className="n-hint">
            Everything below is what Nova requires on a <strong>{type?.name ?? 'policy'}</strong>.
            It is what the quote form asks about and what Claude checks each quote against.
          </p>
        </div>
      </div>

      <div className="n-card">
        <div className="n-card-head">
          <h2>What we require</h2>
          <div className="n-row">{edit('standard')}</div>
        </div>
        {myStandards.length === 0 ? (
          <Empty title="Nothing required on this kind of policy yet">Add what every quote
            must have — ordinance or law, replacement cost, an occurrence form.</Empty>
        ) : (
          <DataTable rows={myStandards} rowKey={(st: any) => st.id} stickyKey="ins.standards" caption="What we require"
            empty={<Empty title="Nothing required on this kind of policy yet" />}
            columns={[
              { key: 'name', label: 'Standard' },
              { key: 'requirement', label: 'What we require', render: (st: any) => (<>{st.requirement ?? '—'}
                {st.minimum_amount != null && <>&nbsp;· at least {fmtMoney(st.minimum_amount)}</>}</>) },
              { key: 'severity', label: 'How firm', render: (st: any) => <Badge tone={st.severity === 'must' ? 'stop' : 'warn'}>{SEVERITY_LABEL[st.severity]}</Badge> },
              { key: 'types', label: 'Also on', sortValue: (st: any) => typeNames(st.policy_type_ids), render: (st: any) => <span className="n-sub">{typeNames(st.policy_type_ids)}</span> },
              { key: 'edit', label: 'Edit', noSort: true, render: (st: any) => edit('standard', st) },
            ]} />
        )}
        <div className="n-card-body n-ruled n-footnote">
          A quote that does not meet a <strong>required</strong> standard is not acceptable, whatever
          it costs. A <strong>preferred</strong> one shows as a warning to weigh.
        </div>
      </div>

      <div className="n-card">
        <div className="n-card-head">
          <h2>Exclusions</h2>
          <div className="n-row">{edit('exclusion')}</div>
        </div>
        {myExclusions.length === 0 ? (
          <Empty title="No exclusions are listed for this kind of policy" />
        ) : (
          <DataTable rows={['never', 'prefer_not', 'acceptable'].flatMap((stance) => myExclusions.filter((e) => e.stance === stance))}
            rowKey={(e: any) => e.id} stickyKey="ins.exclusions" caption="Exclusions"
            empty={<Empty title="No exclusions are listed for this kind of policy" />}
            columns={[
              { key: 'name', label: 'Exclusion' },
              { key: 'stance', label: 'Our stance', render: (e: any) => <Badge tone={STANCE_TONE[e.stance] ?? 'neutral'}>{STANCE_LABEL[e.stance]}</Badge> },
              { key: 'note', label: 'Note', render: (e: any) => <span className="n-sub">{e.note ?? '—'}</span> },
              { key: 'types', label: 'Also on', sortValue: (e: any) => typeNames(e.policy_type_ids), render: (e: any) => <span className="n-sub">{typeNames(e.policy_type_ids)}</span> },
              { key: 'edit', label: 'Edit', noSort: true, render: (e: any) => edit('exclusion', e) },
            ]} />
        )}
        <div className="n-card-body n-ruled n-footnote">
          A quote carrying a <strong>never</strong> exclusion is not acceptable whatever it costs.
          <strong> Prefer not</strong> shows as a warning so it can be weighed.
        </div>
      </div>

      <div className="n-card">
        <div className="n-card-head">
          <h2>Sub-limits we ask for</h2>
          <div className="n-row">{edit('sublimit')}</div>
        </div>
        {mySublimits.length === 0 ? (
          <Empty title="No sub-limits are listed for this kind of policy" />
        ) : (
          <DataTable rows={mySublimits} rowKey={(sl: any) => sl.id} stickyKey="ins.sublimits" caption="Sub-limits we ask for"
            empty={<Empty title="No sub-limits are listed for this kind of policy" />}
            columns={[
              { key: 'name', label: 'Sub-limit' },
              { key: 'minimum_amount', label: 'Minimum', kind: 'num', sortValue: (sl: any) => (sl.minimum_amount == null ? null : Number(sl.minimum_amount)),
                render: (sl: any) => (sl.minimum_amount ? fmtMoney(sl.minimum_amount) : '—') },
              { key: 'note', label: 'Note', render: (sl: any) => <span className="n-sub">{sl.note ?? '—'}</span> },
              { key: 'types', label: 'Also on', sortValue: (sl: any) => typeNames(sl.policy_type_ids), render: (sl: any) => <span className="n-sub">{typeNames(sl.policy_type_ids)}</span> },
              { key: 'edit', label: 'Edit', noSort: true, render: (sl: any) => edit('sublimit', sl) },
            ]} />
        )}
      </div>

      <div className="n-card">
        <div className="n-card-head"><h2>The switching hurdle</h2></div>
        <div className="n-card-body">
          <p className="n-small n-m0">
            Nova does not move broker for a small saving. A challenger has to come in cheaper by at least:
          </p>
          <DL className="n-cols-4" items={orderedBands(settings).map((b, i, all) => ({ label: bandLabel(b, all[i - 1]), value: `${b.pct}%`, mono: true }))} />
          <p className="n-sub">
            On top of the price, a quote must carry the same or broader cover and name Nova Realty
            Management as additional insured. Nova does not sign a broker of record letter for anyone.
            The bands are changed on the Reminders tab.
          </p>
        </div>
      </div>

      {dlg && (
        <Drawer onClose={() => setDlg(null)}
          title={`${dlg.row ? 'Edit' : 'Add'} ${dlg.kind === 'standard' ? 'a standard'
            : dlg.kind === 'exclusion' ? 'an exclusion' : 'a sub-limit'}`}>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const id = dlg.row?.id ?? null;
            const r = await run(() => dlg.kind === 'standard' ? saveStandard(id, fd)
              : dlg.kind === 'exclusion' ? saveExclusion(id, fd) : saveSublimit(id, fd));
            if (r.ok) setDlg(null);
          }}>
            <div className="n-field">
              <label htmlFor="std-name">Name</label>
              <input id="std-name" name="name" defaultValue={dlg.row?.name ?? ''} required autoFocus
                placeholder={dlg.kind === 'standard' ? 'e.g. Ordinance or law — Coverage A' : ''} />
            </div>
            {dlg.kind === 'standard' && (
              <>
                <div className="n-field">
                  <label htmlFor="std-requirement">What we require</label>
                  <input id="std-requirement" name="requirement" defaultValue={dlg.row?.requirement ?? ''}
                    placeholder="e.g. Included, at the building limit" />
                  <div className="n-hint">In words a broker would recognise — Claude checks quotes against it.</div>
                </div>
                <div className="n-form-grid">
                  <div className="n-field">
                    <label htmlFor="std-severity">How strict</label>
                    <select id="std-severity" className="n-select" name="severity" defaultValue={dlg.row?.severity ?? 'must'}>
                      <option value="must">Required — a quote without it is out</option>
                      <option value="want">Preferred — flagged, not ruled out</option>
                    </select>
                  </div>
                  <div className="n-field">
                    <label htmlFor="std-minimum-amount">Minimum amount</label>
                    <input id="std-minimum-amount" className="n-input money" name="minimum_amount" placeholder="optional"
                      defaultValue={dlg.row?.minimum_amount ?? ''} />
                  </div>
                </div>
              </>
            )}
            {dlg.kind === 'exclusion' && (
              <div className="n-field">
                <label htmlFor="std-stance">Our stance</label>
                <select id="std-stance" className="n-select" name="stance" defaultValue={dlg.row?.stance ?? 'prefer_not'}>
                  <option value="never">Never — rules the quote out</option>
                  <option value="prefer_not">Prefer not — flagged as a warning</option>
                  <option value="acceptable">Acceptable</option>
                </select>
              </div>
            )}
            {dlg.kind === 'sublimit' && (
              <div className="n-field">
                <label htmlFor="std-minimum-amount-2">Minimum we ask for</label>
                <input id="std-minimum-amount-2" className="n-input money" name="minimum_amount" defaultValue={dlg.row?.minimum_amount ?? ''} />
              </div>
            )}
            <div className="n-field">
              <label htmlFor="std-note">Note</label>
              <input id="std-note" name="note" defaultValue={dlg.row?.note ?? ''} placeholder="optional" />
            </div>
            <div className="n-field">
              <label>Applies to</label>
              <div className="n-stack tight">
                {groupTypes(policyTypes).map((g) => (
                  <div key={g.category} className="n-row">
                    <span className="n-label">{CATEGORY_SHORT[g.category]}</span>
                    {g.types.map((t: any) => (
                      <label key={t.id} className="n-check">
                        <input type="checkbox" name="policy_type_ids" value={t.id}
                          defaultChecked={dlg.row ? (dlg.row.policy_type_ids ?? []).includes(t.id)
                            : t.id === typeId} />
                        <span>{t.name}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              {dlg.kind !== 'standard' && (
                <div className="n-hint">Leave every box empty and it applies to every kind of policy.</div>
              )}
            </div>
            <div className="n-row end">
              {dlg.row && (
                <Button className="n-pull" disabled={busy}
                  onClick={async () => {
                    const r = await run(() => retireStandard(TABLE[dlg.kind], dlg.row.id));
                    if (r.ok) setDlg(null);
                  }}>Take it off the list</Button>
              )}
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Save</Button>
            </div>
          </form>
        </Drawer>
      )}
    </>
  );
}
