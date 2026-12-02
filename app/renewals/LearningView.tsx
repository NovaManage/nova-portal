'use client';

/**
 * What our renewals show (owner, Dec 2 2026): how the office actually chooses and what it actually
 * accepts, from every renewal recorded in the portal, and the changes to Our standards that follow.
 * Each suggestion is applied or dismissed by a person; nothing changes by itself. The rules and the
 * reading are lib/renewal-learning.ts and lib/renewal-learning-run.ts.
 */

import { useState } from 'react';
import { Alert, Badge, Button, DataTable, Empty, Figures, TextButton, fmtDate, fmtMoney, plural } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { learnFromRenewals, decideSuggestion } from '@/lib/renewal-learning-run';
import type { Facts, Suggestion } from '@/lib/renewal-learning';

const KIND: Record<Suggestion['kind'], string> = { standard: 'Standard', sublimit: 'Sub-limit', exclusion: 'Exclusion', process: 'How we work' };
const STANCE: Record<string, string> = { never: 'never accept', prefer_not: 'would rather not', acceptable: 'acceptable' };

/** The change a suggestion would make, in a line. */
function changeLine(s: Suggestion): string {
  const p = s.proposed ?? {};
  if (s.action === 'note') return `${s.name} (how we work; nothing on Our standards changes).`;
  if (s.action === 'remove') return `Take ${s.name} off Our standards.`;
  if (s.action === 'add') {
    return s.kind === 'standard' ? `Add a standard: ${s.name}${p.requirement ? ` (${p.requirement})` : ''}, ${p.severity === 'must' ? 'a must' : 'wanted'}.`
      : s.kind === 'exclusion' ? `Add an exclusion: ${s.name}, ${STANCE[p.stance] ?? 'would rather not'}.`
      : `Add a sub-limit: ${s.name}${p.minimum_amount != null ? `, at least ${fmtMoney(p.minimum_amount)}` : ''}.`;
  }
  return s.kind === 'standard' ? `${s.name}: make it ${p.severity === 'must' ? 'a must' : 'wanted, not a must'}${p.requirement ? `; “${p.requirement}”` : ''}.`
    : s.kind === 'exclusion' ? `${s.name}: ${STANCE[p.stance] ?? 'change its stance'}.`
    : `${s.name}: ask for at least ${p.minimum_amount != null ? fmtMoney(p.minimum_amount) : 'a different amount'}.`;
}

export default function LearningView({ learning }: { learning: any | null }) {
  const canEdit = useCan('insurance.renewals.standards', 'edit');
  // The premium change is worked out from premiums: shown only to people who may see them.
  const seesMoney = useCan('insurance.policies.money');
  const { run, busy } = useRun();
  const [why, setWhy] = useState<Record<string, string>>({});
  const [dismissing, setDismissing] = useState<string | null>(null);

  const look = canEdit && (
    <Button variant={learning ? undefined : 'primary'} disabled={busy} onClick={() => run(() => learnFromRenewals())}>
      {busy ? 'Reading every renewal…' : learning ? 'Look again' : 'Look at our renewals'}</Button>
  );
  if (!learning) {
    return <Empty title="Not looked at yet" action={look || undefined}>
      Reads every renewal recorded here: which quote was chosen and why, what was accepted short of what we ask, and what
      brokers were asked again and again. Then suggests what to change on Our standards, for you to apply or dismiss.</Empty>;
  }

  const f: Facts | null = learning.facts ?? null;
  const all: Suggestion[] = learning.suggestions ?? [];
  const open = all.filter((s) => (s.status ?? 'open') === 'open');
  const decided = all.filter((s) => s.status && s.status !== 'open');
  const median = (xs: number[]) => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const change = f ? median(f.changes) : null;
  // Where quotes fall short of what we wrote down, most often first: the evidence behind the suggestions.
  const short = f ? [
    ...f.standards.filter((s) => s.notMet || s.notShown).map((s) => ({ key: `s${s.id}`, what: s.name, kind: 'Standard',
      fell: s.notMet, chosen: s.chosenNotMet, silent: s.notShown })),
    ...f.sublimits.filter((s) => s.below || s.notStated).map((s) => ({ key: `l${s.id}`, what: s.name, kind: 'Sub-limit',
      fell: s.below, chosen: s.chosenBelow, silent: s.notStated })),
    ...f.exclusions.filter((e) => e.seen).map((e) => ({ key: `e${e.id}`, what: `${e.name} (${STANCE[e.stance] ?? e.stance})`, kind: 'Exclusion',
      fell: e.seen, chosen: e.onChosen, silent: null as number | null })),
  ].sort((a, b) => b.chosen - a.chosen || b.fell - a.fell) : [];

  return (
    <div className="n-stack">
      <div className="n-row between">
        <p className="n-sub n-m0">Looked {fmtDate(String(learning.made_at).slice(0, 10))}, from {plural(learning.renewals, 'renewal')} and {plural(learning.quotes, 'quote')}.</p>
        {look}
      </div>
      {f && f.decided > 0 && (
        <Figures label="How we choose" items={[
          { label: 'Decided', value: String(f.decided), sub: `of ${plural(f.renewals, 'renewal')}` },
          { label: 'Cheapest chosen', value: `${f.cheapestChosen}`, sub: `of ${f.decided}` },
          { label: 'Current broker kept', value: `${f.incumbentKept}`, sub: `of ${f.decided}` },
          { label: 'Carrier changed', value: `${f.carrierChanged}`, sub: `of ${f.decided}` },
          seesMoney && change != null && { label: 'Typical premium change', value: `${change > 0 ? '+' : ''}${change.toFixed(1)}%`, sub: 'the median, chosen quote on last term' },
        ]} />
      )}
      {learning.model ? <p>{learning.summary}</p>
        : learning.summary ? <Alert tone="info" title="These are the rules’ suggestions only.">{learning.summary}</Alert> : null}

      <section className="n-stack tight">
        <h3 className="n-h3">{open.length ? `${plural(open.length, 'suggestion')} to decide` : 'Nothing to decide'}</h3>
        {!open.length && <p className="n-hint">What we do and what Our standards say agree, as far as the renewals show.</p>}
        <ul className="n-stack">
          {open.map((s) => (
            <li key={s.id} className="n-stack tight">
              <span><Badge tone="info">{KIND[s.kind]}</Badge> <strong>{changeLine(s)}</strong></span>
              <span className="n-small">{s.why}</span>
              <span className="n-hint">{s.evidence}{s.source === 'claude' ? ' · read by Claude' : ''}</span>
              {canEdit && (dismissing === s.id ? (
                <div className="n-row">
                  <input className="n-input" aria-label={`Why dismiss: ${s.name}`} value={why[s.id] ?? ''} placeholder="Why not (kept for the next look)"
                    onChange={(e) => setWhy((x) => ({ ...x, [s.id]: e.target.value }))} />
                  <Button size="sm" disabled={busy || !(why[s.id] ?? '').trim()}
                    onClick={async () => { const r = await run(() => decideSuggestion(learning.id, s.id, false, why[s.id] ?? '')); if (r.ok) setDismissing(null); }}>Dismiss</Button>
                  <TextButton onClick={() => setDismissing(null)}>Cancel</TextButton>
                </div>
              ) : (
                <div className="n-row">
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => decideSuggestion(learning.id, s.id, true, ''))}>
                    {s.action === 'note' ? 'Mark as done' : 'Apply it'}</Button>
                  <TextButton onClick={() => setDismissing(s.id)}>Dismiss</TextButton>
                </div>
              ))}
            </li>
          ))}
        </ul>
      </section>

      {short.length > 0 && (
        <DataTable caption="Where quotes fall short of what we ask" compact rows={short} rowKey={(r: any) => r.key} defaultSort={null}
          columns={[
            { key: 'what', label: 'What we ask', render: (r: any) => <>{r.what}<div className="n-sub">{r.kind}</div></> },
            { key: 'fell', label: 'Quotes short of it', kind: 'num' },
            { key: 'chosen', label: 'Chosen anyway', kind: 'num' },
            { key: 'silent', label: 'Did not say', kind: 'num', render: (r: any) => (r.silent == null ? '' : r.silent) },
          ]} />
      )}

      {decided.length > 0 && (
        <section className="n-stack tight">
          <h3 className="n-h3">Decided</h3>
          <ul className="n-stack tight">
            {decided.map((s: any) => (
              <li key={s.id} className="n-small"><Badge tone={s.status === 'applied' ? 'ok' : 'neutral'}>{s.status === 'applied' ? 'Applied' : 'Dismissed'}</Badge>{' '}
                {changeLine(s)}{s.note ? ` — ${s.note}` : ''}{s.decided_at ? ` (${fmtDate(String(s.decided_at).slice(0, 10))})` : ''}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
