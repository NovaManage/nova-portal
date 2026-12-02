/**
 * A test run: the whole process, on a past run's real figures, changing nothing.
 *
 * The guide's status machine reads one thing to know where a run stands — the state kept
 * against it. So a test run keeps its own state in `payroll_run_demos` and hands that to
 * the guide instead. Every step then behaves exactly as it would on the day, because it is
 * the same code reading the same shape, and the run itself is only ever read.
 *
 * What a click cannot do here is the point: no Fingercheck pull, no Rent Manager write, no
 * email, no change to the real run's state, and no touch of the stamp that real runs' stored
 * figures hang on. The sandbox records what it would have done and moves on.
 */

export type DemoAct =
  | { kind: 'tick'; key: string; on: boolean; note?: string | null }
  | { kind: 'pull' }
  | { kind: 'send_review' }
  | { kind: 'upload_cts' }
  | { kind: 'upload_register' }
  | { kind: 'figures' }
  | { kind: 'tovi_link' }
  | { kind: 'tovi_sent' }
  | { kind: 'tovi_approved'; note?: string | null }
  | { kind: 'processed' }
  | { kind: 'ack_diffs' }
  | { kind: 'post_all' }
  | { kind: 'gl_check' }
  | { kind: 'bill_paid'; id: string; paid: boolean; note?: string | null }
  | { kind: 'close' }
  | { kind: 'override'; step: string; reason: string }
  | { kind: 'clear_override'; step: string };

/** What each act is called in the test run's own history. */
export const DEMO_SAYS: Record<DemoAct['kind'], string> = {
  tick: 'Ticked an item',
  pull: 'Pulled from Fingercheck',
  send_review: 'Sent the exceptions to the reviewer',
  upload_cts: 'Uploaded the MyCTSavings export',
  upload_register: 'Loaded the Preview register',
  figures: 'Confirmed the back-charges',
  tovi_link: 'Sent the approver his approval link',
  tovi_sent: 'Sent the approver the packet',
  tovi_approved: 'Recorded the approver’s approval',
  processed: 'Marked the payroll processed',
  ack_diffs: 'Looked at the differences from the register',
  post_all: 'Posted the bills and charges to Rent Manager',
  gl_check: 'Found the general ledger in Rent Manager',
  bill_paid: 'Marked a bill paid',
  close: 'Closed the run',
  override: 'Passed a step without its check',
  clear_override: 'Took an override off',
};

/**
 * Apply one act to a test run's state.
 *
 * Deliberately the same field names the real actions write, so nothing downstream has to
 * know it is a test. `fp` is the run's fingerprint, which the real actions also store, so a
 * decision made in the sandbox goes stale on a change exactly as it would on the day.
 */
export function applyDemoAct(state: any, act: DemoAct, fp: string, who: string | null): any {
  const s = structuredClone(state ?? {});
  const at = new Date().toISOString();
  s.steps = s.steps ?? {};
  const step = (k: string) => (s.steps[k] = s.steps[k] ?? {});

  switch (act.kind) {
    case 'tick':
      s.checklist = s.checklist ?? {};
      if (act.on) s.checklist[act.key] = { done: true, note: act.note?.trim() || null, by: who, at };
      else delete s.checklist[act.key];
      break;

    /* The reads and uploads: a test run cannot fetch or receive a file, so it records that
       the thing arrived and lets the step move on. The figures stay the run's own. */
    case 'pull': s.demoPulledAt = at; break;
    case 'send_review': s.demoSentReviewAt = at; break;
    case 'upload_cts': s.demoCtsAt = at; break;
    case 'upload_register': s.demoRegisterAt = at; break;

    case 'figures':
      step('figures').done_at = at;
      step('figures').done_by = who;
      step('figures').fingerprint = fp;
      break;

    case 'tovi_link':
      s.tovi = { sent_at: at, sent_by: who, fingerprint: fp, sent_to: 'approver@example.com', by_link: true };
      break;
    case 'tovi_sent':
      s.tovi = { sent_at: at, sent_by: who, fingerprint: fp };
      break;
    case 'tovi_approved':
      s.tovi = { ...(s.tovi ?? {}), approved_at: at, approved_by: who, approved_label: 'in the test run',
        note: act.note?.trim() || null, fingerprint: fp };
      /* As on the real run (figuresConfirmedByApproval in lib/payroll-guide): his approval confirms Step 6
         when it was not confirmed on these figures. This file stays free of imports, so it is said here. */
      if (!(s.steps?.figures?.done_at && s.steps.figures.fingerprint === fp)) {
        s.steps = s.steps ?? {};
        s.steps.figures = { ...(s.steps.figures ?? {}), done_at: at, done_by: who, fingerprint: fp, by_approval: true };
      }
      break;

    case 'processed': s.processed = { at, by: who }; break;
    case 'ack_diffs': s.tieAck = { fingerprint: fp, at, by: who }; break;

    case 'post_all': s.demoPostedAt = at; break;
    case 'gl_check': s.demoGlAt = at; break;

    case 'bill_paid':
      s.payments = s.payments ?? {};
      s.payments[act.id] = act.paid
        ? { ...(s.payments[act.id] ?? {}), paid: true, manual: act.note?.trim() || 'marked paid in the test run', checked_at: at }
        : { ...(s.payments[act.id] ?? {}), paid: false, manual: null, checked_at: at };
      s.paymentsCheckedAt = at;
      break;

    case 'close': s.demoClosedAt = at; break;

    case 'override':
      step(act.step).override = { reason: act.reason, by: who, at, fingerprint: fp };
      break;
    case 'clear_override':
      delete step(act.step).override;
      break;
  }
  return s;
}

/**
 * What a test run has to pretend about the world, so steps that wait on something outside
 * the portal can be walked through. On the day these come from a pull, an upload or a
 * Rent Manager job; here the sandbox's own record of "it arrived" stands in for them.
 */
export function demoOverlay(guide: any, state: any) {
  const g = structuredClone(guide);
  const sent = (k: string) => Boolean(state?.[k]);
  for (const s of g.steps as any[]) {
    if (s.key === 'review' && sent('demoSentReviewAt')) s.data = { ...s.data, sentAt: state.demoSentReviewAt };
    if (s.key === 'entry' && sent('demoCtsAt')) {
      s.data = { ...s.data, ctsUpload: s.data?.ctsUpload ?? { at: state.demoCtsAt, fileName: 'test-export.csv', count: 47 } };
    }
  }
  return g;
}
