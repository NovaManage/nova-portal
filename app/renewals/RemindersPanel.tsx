'use client';
import { Badge, Button, DL, DataTable, Field, fmtDateTime, fmtDate } from '@/components/ui';

/**
 * The reminder emails and the switching hurdle: when the renewal notices go
 * out, to whom, and what a challenger has to beat. Unchanged from before the
 * renewals were made a guided flow — it only moved to its own file.
 */

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { orderedBands, bandLabel, type Settings, type HurdleBand } from '@/lib/renewal';
import {
  saveRenewalSettings, testRenewalReminder, previewRenewalRun, previewNoticeNudges,
} from '@/lib/actions';

export default function RemindersPanel({ settings, rawSettings, runs = [], upcoming }: {
  settings: Settings; rawSettings: any; runs: any[]; upcoming: any[];
}) {
  const { run, busy } = useRun();
  const canSettings = useCan('insurance.renewal_settings', 'allow');
  const canTest = useCan('insurance.send_test_reminder', 'allow');
  const [editSettings, setEditSettings] = useState(false);
  const [bands, setBands] = useState<HurdleBand[]>(() => orderedBands(settings));
  const [testFor, setTestFor] = useState('');
  const [testKind, setTestKind] = useState('start');
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <>
      <div className="n-card">
        <div className="n-card-head">
          <h2>Reminder emails</h2>
          <div className="n-row">
            <span className={`n-badge ${rawSettings?.reminders_active ? 'ok' : 'mute'}`}>
              {rawSettings?.reminders_active ? 'on' : 'off'}
            </span>
            {canSettings && !editSettings && (
              <Button size="sm"
                onClick={() => setEditSettings(true)}>Edit settings</Button>
            )}
          </div>
        </div>
        {!editSettings ? (
          <div className="n-card-body">
            <DL className="n-cols-4" items={[
              { label: 'Send to', value: (rawSettings?.recipients ?? []).join(', ') || 'Nobody yet' },
              { label: 'Start shopping', value: `${settings.days_before_start} days before expiry` },
              { label: 'Incumbent quote due', value: `${settings.days_incumbent_due} days before expiry` },
              { label: 'Other brokers answer', value: `${settings.days_others_due} days before expiry` },
              { label: 'Weekend dates', value: settings.business_days_only ? 'Moved back to the Friday' : 'Left as they fall' },
            ]} />

            <div className="n-label">
              The switching hurdle
            </div>
            <DL className="n-cols-4" items={orderedBands(settings).map((b, i, all) => ({ label: bandLabel(b, all[i - 1]), value: `${b.pct}%`, mono: true }))} />
          </div>
        ) : (
        <div className="n-card-body">
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => saveRenewalSettings(new FormData(e.currentTarget)));
            if (r.ok) setEditSettings(false);
          }}>
            <fieldset disabled={!canSettings} className="n-fieldset">
              <div className="n-field">
                <label htmlFor="rem-recipients">Send to</label>
                <input id="rem-recipients" name="recipients"
                  defaultValue={(rawSettings?.recipients ?? []).join(', ')} />
                <div className="n-hint">
                  Comma separated. Everyone listed gets every renewal notice.
                </div>
              </div>

              <div className="n-label">
                When the reminders go out
              </div>
              <div className="n-grid c3">
                <Field label="Start shopping" htmlFor="rem-start">
                  <span className="n-with-unit"><input id="rem-start" className="n-input money" type="number" name="days_before_start"
                    defaultValue={settings.days_before_start} /><span>days before expiry</span></span>
                </Field>
                <Field label="Incumbent quote due" htmlFor="rem-incumbent">
                  <span className="n-with-unit"><input id="rem-incumbent" className="n-input money" type="number" name="days_incumbent_due"
                    defaultValue={settings.days_incumbent_due} /><span>days before expiry</span></span>
                </Field>
                <Field label="Other brokers answer" htmlFor="rem-others">
                  <span className="n-with-unit"><input id="rem-others" className="n-input money" type="number" name="days_others_due"
                    defaultValue={settings.days_others_due} /><span>days before expiry</span></span>
                </Field>
              </div>

              <label className="n-check">
                <input type="checkbox" name="business_days_only"
                  defaultChecked={settings.business_days_only} />
                <span>Move a weekend date back to the Friday</span>
              </label>

              <div className="n-label">
                The switching hurdle
              </div>
              <p className="n-sub">
                Bands run from the bottom up. Leave the last upper bound blank — that band
                applies to everything above the one before it.
              </p>

              <div className="n-stack tight">
                {bands.map((b, i) => (
                  <div className="n-row n-row-loose" key={i}>
                    <Field label="Up to" htmlFor={`rem-upto-${i}`}>
                      <input id={`rem-upto-${i}`} className="n-input money" name="band_upto"
                        placeholder={b.upTo == null ? 'no limit' : ''}
                        defaultValue={b.upTo ?? ''}
                        onChange={(e) => {
                          const next = [...bands];
                          next[i] = { ...next[i],
                            upTo: e.target.value === '' ? null : Number(e.target.value) };
                          setBands(next);
                        }} />
                    </Field>
                    <Field label="Cheaper by" htmlFor={`rem-pct-${i}`}>
                      <span className="n-with-unit">
                        <input id={`rem-pct-${i}`} className="n-input money" name="band_pct" defaultValue={b.pct} />
                        <span>%</span>
                      </span>
                    </Field>
                    <span className="n-sub n-self-end">{bandLabel(b, bands[i - 1])}</span>
                    <Button size="sm" className="n-self-end"
                      disabled={bands.length < 2}
                      onClick={() => setBands(bands.filter((_, j) => j !== i))}>
                      Remove the band
                    </Button>
                  </div>
                ))}
              </div>
              <Button size="sm"
                onClick={() => {
                  const bounded = bands.filter((b) => b.upTo != null);
                  const open = bands.filter((b) => b.upTo == null);
                  const last = (bounded[bounded.length - 1]?.upTo as number) ?? 0;
                  setBands([...bounded, { upTo: last * 2 || 10000, pct: 5 }, ...open]);
                }}>Add a band</Button>

              <label className="n-check">
                <input type="checkbox" name="reminders_active"
                  defaultChecked={rawSettings?.reminders_active ?? true} />
                <span>Send renewal reminders automatically</span>
              </label>

              <label className="n-check">
                <input type="checkbox" name="notice_nudges_active"
                  defaultChecked={rawSettings?.notice_nudges_active ?? true} />
                <span>
                  Nudge about unanswered notices
                  <small className="n-sub n-block">
                    One digest a day, at 14, 7, 3, 2 and 1 business days, the day
                    itself, then every working day it is late.
                  </small>
                </span>
              </label>

              <div className="n-row">
                <Button variant="primary" type="submit" disabled={busy || !canSettings}>Save settings</Button>
                <Button
                  onClick={() => { setEditSettings(false); setBands(orderedBands(settings)); }}>
                  Cancel
                </Button>
              </div>
            </fieldset>
          </form>
        </div>
        )}
      </div>


      <div className="n-card">
        <div className="n-card-head"><h2>Test it</h2></div>
        <div className="n-card-body">
          <p className="n-sub">
            Reminders run automatically each weekday morning. These two let you check the
            wiring without waiting for a date to come round.
          </p>
          <div className="n-row">
            <div>
              <label>Policy</label>
              <select className="n-select" value={testFor} onChange={(e) => setTestFor(e.target.value)}>
                <option value="">Pick a policy…</option>
                {upcoming.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.policy_number} — expires {fmtDate(p.expiration_date)}
                  </option>
                ))}
              </select>
            </div>
            <div >
              <label>Which notice</label>
              <select className="n-select" value={testKind} onChange={(e) => setTestKind(e.target.value)}>
                <option value="start">Time to shop</option>
                <option value="incumbent_due">Incumbent quote due</option>
                <option value="others_due">Other brokers due</option>
              </select>
            </div>
            <div className="n-self-end">
              <Button disabled={busy || !testFor || !canTest}
                onClick={() => run(() =>
                  testRenewalReminder(testFor, testKind, origin), false)}>
                Send me a test
              </Button>
            </div>
          </div>
          <div>
            <div className="n-label">The scheduled run</div>
            {runs.length === 0 ? (
              <div className="n-alert warn">
                <strong>This job has never run.</strong> Reminders only go out when the
                schedule fires it; nothing has, so nothing has been sent.
              </div>
            ) : (
              <DataTable rows={runs} rowKey={(r: any) => r.id} stickyKey="ins.reminders.runs" caption="Reminder runs"
                columns={[
                  { key: 'ran_at', label: 'When', render: (r: any) => <span className="n-nowrap">{fmtDateTime(r.ran_at)}</span> },
                  { key: 'source', label: 'From' },
                  { key: 'due', label: 'Due', kind: 'num' },
                  { key: 'sent', label: 'Sent', kind: 'num' },
                  { key: 'outcome', label: 'Outcome', sortValue: (r: any) => (r.error ? 2 : r.skipped?.length ? 1 : 0), render: (r: any) => (r.error
                    ? <Badge tone="stop" className="wrap">{r.error}</Badge>
                    : r.skipped?.length
                      ? <span title={r.skipped.join('; ')}>{r.skipped.length} skipped</span>
                      : <Badge tone="ok">Clean</Badge>) },
                ]} />
            )}
          </div>

          <div className="n-row">
            <Button disabled={busy || !canTest}
              onClick={() => run(() => previewRenewalRun(origin), false)}>
              What would go out today?
            </Button>
            <Button disabled={busy || !canTest}
              onClick={() => run(() => previewNoticeNudges(origin), false)}>
              Which notices would be nudged?
            </Button>
          </div>
          <div className="n-hint">
            Both report what the scheduled run would send, without sending anything.
            {!canTest && ' You don’t have permission to send a test reminder, so these are switched off.'}
          </div>
        </div>
      </div>
    </>
  );
}
