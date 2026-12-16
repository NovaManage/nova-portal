/**
 * What collections writes to Rent Manager, each step pressed for by a person.
 *
 *  - Issue the NTQ: start the eviction on the tenant at the Notice to Quit
 *    stage, merge the NTQ letter template, post the NTQ fee, write the note.
 *  - Escalate: move the eviction to the stage the court milestone belongs to,
 *    with its date, and close it with the outcome when the case ends.
 *  - Attorney prep: late fees since the NTQ removed, open rent and the
 *    recurring rent changed to U&O, late fees switched off — and put back after.
 *  - Reinstatement: merge the reinstatement letter for the PM to email.
 *
 * Every step is idempotent: it reads Rent Manager first and does nothing that
 * is already done, so pressing again after a failure finishes the job rather
 * than doubling it. Every write is logged (collections_rm_writes) with what was
 * sent and what came back. Codes, stages and templates are found by name in the
 * tenant's own location. Nothing here runs unless RM_ENABLE_POSTING is "true".
 *
 * The Rent Manager API has no partial update: a change re-sends the whole
 * record as read, with only the changed fields altered.
 */

import { RmClient, RmError, rmPostingEnabled, rmManagementFeeOverride } from '@/lib/rm-client';
import { nowNY } from '@/lib/dates';
import { DO_NOT_NTQ, addDays, fmtDay, money, todayNY } from '@/lib/collections';
import { NTQ_STAGE, keepsLateFee, closeOutcome, type RmUndoPlan } from '@/lib/collections-stages';
export { keepsLateFee };

type Db = any;
const d10 = (s: any) => (s ? String(s).slice(0, 10) : null);
const norm = (s: any) => String(s ?? '').trim().toLowerCase();

export type StepResult = { step: string; ok: boolean; skipped?: boolean; text: string };

/* ------------------------------------------------------------ codes */

export type LocCodes = {
  stages: { id: number; name: string; order: number; letterTemplateId: number | null }[];
  reasons: Map<string, number>; outcomes: Map<string, number>;
  templates: Map<string, number>; categories: Map<string, number>; charges: Map<string, number>;
  /** Active charge types by their description ("legal fee"): the code (Name) differs by location (LEGAL, LGF). */
  chargeDescs: Map<string, number>;
  /** The income account each charge type posts to: a type change moves the charge to it. */
  glOf: Map<number, number>;
  workflowId: number;
};

const cache = new Map<number, { at: number; codes: LocCodes }>();

export async function codes(rm: RmClient, loc: number): Promise<LocCodes> {
  const hit = cache.get(loc);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.codes;
  const [wf, stages, reasons, outcomes, templates, cats, types] = await Promise.all([
    rm.getAll('EvictionWorkflows', loc, {}),
    rm.getAll('EvictionWorkflowStages', loc, {}),
    rm.getAll('EvictionReasons', loc, {}),
    rm.getAll('EvictionOutcomes', loc, {}),
    rm.getAll('LetterTemplates', loc, { fields: 'LetterTemplateID,Name' }),
    rm.getAll('HistoryCategories', loc, { fields: 'HistoryCategoryID,Name' }),
    rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name,Description,GLAccountID,IsActive' }),
  ]);
  /* The location's own workflow, or none (0). An ID assumed for a location that has no
     workflow of its own would be some other record there; starting an eviction refuses
     without one, and everything that needs no workflow carries on. */
  const workflowId = Number(wf[0]?.EvictionWorkflowID ?? 0);
  const c: LocCodes = {
    workflowId,
    stages: stages.filter((x) => Number(x.EvictionWorkflowID ?? workflowId) === workflowId)
      .map((x) => ({ id: Number(x.EvictionWorkflowStageID), name: String(x.Name), order: Number(x.SortOrder ?? 0),
        letterTemplateId: x.LetterTemplateID > 0 ? Number(x.LetterTemplateID) : null }))
      .sort((a, b) => a.order - b.order),
    reasons: new Map(reasons.map((x) => [norm(x.Name ?? x.Description), Number(x.EvictionReasonID)])),
    outcomes: new Map(outcomes.map((x) => [norm(x.Name ?? x.DisplayValue), Number(x.EvictionOutcomeID)])),
    templates: new Map(templates.map((x) => [norm(x.Name), Number(x.LetterTemplateID)])),
    categories: new Map(cats.map((x) => [norm(x.Name), Number(x.HistoryCategoryID)])),
    charges: new Map(types.map((x) => [norm(x.Name), Number(x.ChargeTypeID)])),
    chargeDescs: new Map(types.filter((x) => x.IsActive !== false && x.Description).map((x) => [norm(x.Description), Number(x.ChargeTypeID)])),
    glOf: new Map(types.filter((x) => Number(x.GLAccountID) > 0).map((x) => [Number(x.ChargeTypeID), Number(x.GLAccountID)])),
  };
  cache.set(loc, { at: Date.now(), codes: c });
  return c;
}

/** A stage by (part of) its name, e.g. "notice to quit", "summons". */
export function stageId(c: LocCodes, ...names: string[]): number | null {
  for (const n of names) {
    const s = c.stages.find((x) => norm(x.name).includes(norm(n)));
    if (s) return s.id;
  }
  return null;
}

const need = <T>(v: T | null | undefined, what: string, loc: number): T => {
  if (v == null) throw new RmError(`${what} was not found in Rent Manager location ${loc}.`);
  return v;
};

/* ------------------------------------------------------------ writing */

export class CaseWriter {
  constructor(private rm: RmClient, private db: Db, private c: any, private by: string | null,
    private note: string | null = null) {}

  get loc() { return Number(this.c.location_id); }
  get tid() { return Number(this.c.tenant_id); }

  private async send(step: string, method: 'POST' | 'DELETE', path: string, body?: unknown, saveOptions?: string) {
    if (!rmPostingEnabled()) {
      throw new RmError('Writing to Rent Manager is switched off (RM_ENABLE_POSTING is not "true" in Vercel).');
    }
    const row: any = { by: this.by, case_id: this.c.id, location_id: this.loc, step, method, path,
      body: body ?? null, note: saveOptions ? `${this.note ? `${this.note} · ` : ''}override: ${saveOptions}` : this.note };
    try {
      const r = await this.rm.request(method, path, { locationId: this.loc, body, scope: 'collections', saveOptions });
      await this.db.from('collections_rm_writes').insert({ ...row, ok: true, response: trim(r.data) });
      return r.data;
    } catch (e: any) {
      await this.db.from('collections_rm_writes').insert({ ...row, ok: false, error: String(e?.message ?? e).slice(0, 800),
        response: trim(e?.body) });
      throw e;
    }
  }

  async tenant() {
    const r = await this.rm.request('GET', `Tenants/${this.tid}`, { locationId: this.loc, query: {
      embeds: 'Evictions,Leases,OpenReceivables,RecurringCharges' } });
    return (Array.isArray(r.data) ? r.data[0] : r.data) ?? null;
  }

  private async openEviction(t?: any) {
    const tt = t ?? await this.tenant();
    // An open eviction carries CloseDate 0001-01-01, so only IsClosed says it is closed.
    return ((tt?.Evictions ?? []) as any[]).filter((e) => e.IsClosed !== true)
      .sort((a, b) => String(b.StartDate).localeCompare(String(a.StartDate)))[0] ?? null;
  }

  private unitOf(t: any) {
    const open = (t?.OpenReceivables ?? [])[0];
    const lease = ((t?.Leases ?? []) as any[]).filter((l) => l.UnitID != null)
      .sort((a, b) => String(b.MoveInDate).localeCompare(String(a.MoveInDate)))[0];
    return { PropertyID: Number(open?.PropertyID ?? lease?.PropertyID ?? t?.PropertyID) || undefined,
      UnitID: Number(open?.UnitID ?? lease?.UnitID) || undefined };
  }

  async note_(step: string, category: string[], text: string) {
    const c = await codes(this.rm, this.loc);
    const cat = category.map((n) => c.categories.get(norm(n))).find((x) => x != null)
      ?? need(c.categories.get('note'), 'History category "Note"', this.loc);
    await this.send(step, 'POST', `Tenants/${this.tid}/HistoryNotes`, [{
      HistoryCategoryID: cat, HistoryDate: nowNY(), Note: text }]);
  }

  /** Recent notes, read fresh: the do-not-NTQ check happens at the moment of issue. */
  async doNotNtqNote(): Promise<string | null> {
    const notes = await this.rm.getAll('HistoryNotes', this.loc, {
      filters: `ParentID,eq,${this.tid};EntityType,eq,Tenant;HistoryDate,ge,${addDays(todayNY(), -45)}`,
      fields: 'HistoryDate,Note' });
    const hit = notes.find((n) => DO_NOT_NTQ.test(String(n.Note ?? '')));
    return hit ? `${d10(hit.HistoryDate)}: ${String(hit.Note).slice(0, 200)}` : null;
  }

  /* --------------------------------------------------- 1. issue the NTQ */

  async issueNtq(s: { ntq_template_name: string; ntq_fee: number },
    who: string): Promise<StepResult[]> {
    const out: StepResult[] = [];
    const c = await codes(this.rm, this.loc);
    const today = todayNY();

    // The safeguard: a PM's "Do NOT issue NTQ" stops this, unless overridden with a reason.
    const dnq = await this.doNotNtqNote();
    if (dnq && !this.c.dnq_override) {
      throw new RmError(`Stopped: Rent Manager has a "Do NOT issue NTQ" note (${dnq}). Override it on the case, with the reason, to go ahead.`);
    }

    let t = await this.tenant();
    let ev = await this.openEviction(t);
    const ntqStage = need(stageId(c, ...NTQ_STAGE), 'The "Notice To Quit" eviction stage', this.loc);

    if (ev && d10(ev.StartDate)! < this.c.approved_on) {
      throw new RmError(`Rent Manager already has an open eviction for this tenant, started ${fmtDay(d10(ev.StartDate))}. Close it in RM, or close this case.`);
    }
    if (ev) out.push({ step: 'eviction', ok: true, skipped: true, text: `Eviction already started in RM ${fmtDay(d10(ev.StartDate))}` });
    else {
      // Non-payment, by name, or nothing: any other reason would be a wrong statement on a legal record.
      const reason = c.reasons.get('non payment of rent');
      await this.send('start_eviction', 'POST', `Tenants/${this.tid}/Evictions`, [{
        EvictionReasonID: need(reason, 'Eviction reason "Non Payment of Rent"', this.loc),
        EvictionWorkflowID: need(c.workflowId || null, 'An eviction workflow', this.loc), StartDate: today, NoticeDate: today,
        CurrentStageID: ntqStage, CurrentStageStartDate: today }]);
      t = await this.tenant();
      ev = await this.openEviction(t);
      if (!ev) throw new RmError('Rent Manager accepted the eviction but it is not on the tenant. Check RM before trying again.');
      out.push({ step: 'eviction', ok: true, text: 'Eviction started at Notice To Quit' });
    }

    // The NTQ letter itself is made by the portal (lib/collections-ntq-letter.ts):
    // Rent Manager's API cannot merge a letter template.

    // The NTQ fee, once.
    const feeType = c.charges.get('ntq') ?? null;
    const has = ((t?.OpenReceivables ?? []) as any[]).some((r) => Number(r.ChargeTypeID) === feeType
      && d10(r.TransactionDate ?? r.Date)! >= this.c.approved_on);
    const posted = has || (await this.rm.getAll('Charges', this.loc, { fields: 'ID,ChargeTypeID,TransactionDate',
      filters: `AccountID,eq,${this.tid};ChargeTypeID,eq,${need(feeType, 'Charge type NTQ', this.loc)};TransactionDate,ge,${this.c.approved_on}` })).length > 0;
    if (posted) out.push({ step: 'ntq_fee', ok: true, skipped: true, text: 'NTQ fee already on the ledger' });
    else if (s.ntq_fee > 0) {
      await this.send('ntq_fee', 'POST', 'Charges', [{ AccountID: this.tid, AccountType: 'Customer', ChargeTypeID: feeType,
        Amount: s.ntq_fee, TransactionDate: today, Comment: 'Notice to Quit Fee', ...this.unitOf(t) }]);
      out.push({ step: 'ntq_fee', ok: true, text: `NTQ fee $${s.ntq_fee} posted` });
    }

    if (!this.c.rm_sync?.ntq_note) {
      await this.note_('ntq_note', ['Eviction', 'Notice to Quit'],
        `NTQ issued from the Nova portal on ${fmtDay(today)}, approved by ${who}.`
        + (this.c.dnq_override ? ` Do-not-NTQ note overridden: ${this.c.dnq_override}` : ''));
      out.push({ step: 'ntq_note', ok: true, text: 'Eviction note written' });
    }
    return out;
  }

  /**
   * An attorney intake: the attorney does the NTQ and everything after it, so Nova
   * only starts the eviction in Rent Manager (Non Payment of Rent, at Notice To
   * Quit) and writes the note. No NTQ fee, no letter. The same "Do NOT issue NTQ"
   * safeguard applies: an intake is still a NTQ.
   */
  async startIntake(who: string): Promise<StepResult[]> {
    const out: StepResult[] = [];
    const c = await codes(this.rm, this.loc);
    const today = todayNY();
    const dnq = await this.doNotNtqNote();
    if (dnq && !this.c.dnq_override) {
      throw new RmError(`Stopped: Rent Manager has a "Do NOT issue NTQ" note (${dnq}). Override it on the case, with the reason, to go ahead.`);
    }
    const t = await this.tenant();
    let ev = await this.openEviction(t);
    if (ev && d10(ev.StartDate)! < this.c.approved_on) {
      throw new RmError(`Rent Manager already has an open eviction for this tenant, started ${fmtDay(d10(ev.StartDate))}. Close it in RM, or close this case.`);
    }
    if (ev) out.push({ step: 'eviction', ok: true, skipped: true, text: `Eviction already started in RM ${fmtDay(d10(ev.StartDate))}` });
    else {
      const ntqStage = need(stageId(c, ...NTQ_STAGE), 'The "Notice To Quit" eviction stage', this.loc);
      const reason = c.reasons.get('non payment of rent');
      // An intake the attorney started earlier keeps its own start date (owner, Nov 2026).
      const start = this.c.issued_on && this.c.issued_on < today ? this.c.issued_on : today;
      await this.send('start_eviction', 'POST', `Tenants/${this.tid}/Evictions`, [{
        EvictionReasonID: need(reason, 'Eviction reason "Non Payment of Rent"', this.loc),
        EvictionWorkflowID: need(c.workflowId || null, 'An eviction workflow', this.loc), StartDate: start,
        CurrentStageID: ntqStage, CurrentStageStartDate: start }]);
      ev = await this.openEviction();
      if (!ev) throw new RmError('Rent Manager accepted the eviction but it is not on the tenant. Check RM before trying again.');
      out.push({ step: 'eviction', ok: true, text: 'Eviction started at Notice To Quit' });
    }
    if (!this.c.rm_sync?.intake_note) {
      await this.note_('intake_note', ['Eviction', 'Notice to Quit'],
        `Signed off to the attorney as an intake from the Nova portal on ${fmtDay(today)}, by ${who}. The attorney serves the NTQ and does the case.`
        + (this.c.dnq_override ? ` Do-not-NTQ note overridden: ${this.c.dnq_override}` : ''));
      out.push({ step: 'intake_note', ok: true, text: 'Eviction note written' });
    }
    return out;
  }

  /**
   * Is the letter in the tenant's history yet? Rent Manager's API has no route
   * that merges a letter template (every likely route was tried against the
   * live API), so a person prints it from the tenant in RM — one click on the
   * eviction — and the portal checks it landed before the case moves on.
   */
  async letter(step: string, since: string, seen: RegExp, name: string): Promise<StepResult> {
    const notes = await this.rm.getAll(`Tenants/${this.tid}/HistoryNotes`, this.loc, {});
    const hit = notes.find((n) => d10(n.HistoryDate)! >= since && seen.test(String(n.Note ?? '')) && Number(n.FileID) > 0);
    return hit ? { step, ok: true, skipped: true, text: `${name} is in RM history (${fmtDay(d10(hit.HistoryDate))})` }
      : { step, ok: false, text: `Print “${name}” from the tenant in RM; the portal checks for it` };
  }

  /** A note in the tenant's history, on or after `since`, whose words match and that has a file attached
   *  (one the portal posted, or one a person added by hand), so the same document is not posted twice. */
  async noteWithFile(since: string, seen: RegExp): Promise<number | null> {
    const notes = await this.rm.getAll(`Tenants/${this.tid}/HistoryNotes`, this.loc, {});
    const hit = notes.find((n) => d10(n.HistoryDate)! >= since && seen.test(String(n.Note ?? '')) && Number(n.FileID) > 0);
    return hit ? Number(hit.HistoryID) || 0 : null;
  }

  /**
   * The served NTQ (signed, with the marshal's return) into the tenant's history:
   * a note under Notice to Quit, with the PDF attached through Rent Manager's
   * upload route (HistoryNotes/{id}/UploadAttachment, a form upload).
   */
  async postServedNtq(bytes: Uint8Array, fileName: string, servedOn: string | null): Promise<StepResult & { noteId?: number }> {
    const c = await codes(this.rm, this.loc);
    const cat = ['notice to quit', 'eviction', 'legal', 'note'].map((n) => c.categories.get(n)).find((x) => x != null);
    const made = await this.send('served_ntq_note', 'POST', `Tenants/${this.tid}/HistoryNotes`, [{
      HistoryCategoryID: need(cat, 'History category "Notice to Quit"', this.loc), HistoryDate: nowNY(),
      Note: `Served NTQ${servedOn ? ` — served ${fmtDay(servedOn)}` : ''} (signed, marshal's return). Uploaded from the Nova portal.` }]);
    const noteId = Number((Array.isArray(made) ? made[0] : made)?.HistoryID);
    if (!(noteId > 0)) throw new RmError('Rent Manager made the note but did not say its number; the file was not attached.');
    const form = new FormData();
    const safe = (fileName || 'Served NTQ.pdf').replace(/[^\w .()-]/g, '').slice(0, 80) || 'Served NTQ.pdf';
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`);
    const path = `HistoryNotes/${noteId}/UploadAttachment`;
    const row: any = { by: this.by, case_id: this.c.id, location_id: this.loc, step: 'served_ntq_file', method: 'POST', path,
      body: { file: safe, bytes: bytes.length }, note: this.note };
    try {
      const r = await this.rm.request('POST', path, { locationId: this.loc, form, scope: 'collections' });
      await this.db.from('collections_rm_writes').insert({ ...row, ok: true, response: trim(r.data) });
    } catch (e: any) {
      await this.db.from('collections_rm_writes').insert({ ...row, ok: false, error: String(e?.message ?? e).slice(0, 800), response: trim(e?.body) });
      throw new RmError(`The note is in Rent Manager but the file could not be attached: ${e?.message ?? e}`);
    }
    return { step: 'served_ntq', ok: true, text: 'Served NTQ posted to the tenant’s history in Rent Manager', noteId };
  }

  /**
   * A letter the portal made, into the tenant's history the way Rent Manager
   * keeps a printed letter: a note with the PDF attached.
   */
  async postLetter(step: string, bytes: Uint8Array, fileName: string, note: string,
    /** History categories to file it under, first found wins (looked up in this location). */
    categories = ['letters', 'letter', 'notice to quit', 'eviction', 'legal', 'note']): Promise<StepResult & { noteId?: number }> {
    const c = await codes(this.rm, this.loc);
    const cat = categories.map((n) => c.categories.get(n)).find((x) => x != null);
    const made = await this.send(`${step}_note`, 'POST', `Tenants/${this.tid}/HistoryNotes`, [{
      HistoryCategoryID: need(cat, 'History category "Note"', this.loc), HistoryDate: nowNY(), Note: note }]);
    const noteId = Number((Array.isArray(made) ? made[0] : made)?.HistoryID);
    if (!(noteId > 0)) throw new RmError('Rent Manager made the note but did not say its number; the letter was not attached.');
    const form = new FormData();
    const safe = fileName.replace(/[^\w .,()-]/g, '').slice(0, 90) || 'Letter.pdf';
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`);
    const path = `HistoryNotes/${noteId}/UploadAttachment`;
    const row: any = { by: this.by, case_id: this.c.id, location_id: this.loc, step: `${step}_file`, method: 'POST', path,
      body: { file: safe, bytes: bytes.length }, note: this.note };
    try {
      const r = await this.rm.request('POST', path, { locationId: this.loc, form, scope: 'collections' });
      await this.db.from('collections_rm_writes').insert({ ...row, ok: true, response: trim(r.data) });
    } catch (e: any) {
      await this.db.from('collections_rm_writes').insert({ ...row, ok: false, error: String(e?.message ?? e).slice(0, 800), response: trim(e?.body) });
      throw new RmError(`The note is in Rent Manager but the letter could not be attached: ${e?.message ?? e}`);
    }
    return { step, ok: true, text: 'Saved to the tenant’s history in Rent Manager', noteId };
  }

  /* ------------------------------------------------- 2. escalate / close */

  /** Moves the eviction to a stage, with the date fields that go with it. */
  async setStage(stageNames: string[], date: string, fields: Record<string, unknown> = {}): Promise<StepResult> {
    const c = await codes(this.rm, this.loc);
    const ev = await this.openEviction();
    if (!ev) return { step: 'stage', ok: false, text: 'No open eviction in RM to move' };
    const sid = need(stageId(c, ...stageNames), `Eviction stage "${stageNames[0]}"`, this.loc);
    if (Number(ev.CurrentStageID) === sid && Object.entries(fields).every(([k, v]) => d10(ev[k]) === d10(v) || ev[k] === v)) {
      return { step: 'stage', ok: true, skipped: true, text: `Already at ${c.stages.find((x) => x.id === sid)?.name}` };
    }
    await this.send('stage', 'POST', `Tenants/${this.tid}/Evictions`, [{ ...ev,
      CurrentStageID: sid, CurrentStageStartDate: Number(ev.CurrentStageID) === sid ? ev.CurrentStageStartDate : date, ...fields }]);
    return { step: 'stage', ok: true, text: `RM eviction moved to ${c.stages.find((x) => x.id === sid)?.name}` };
  }

  async setFields(fields: Record<string, unknown>, step = 'eviction_fields'): Promise<StepResult> {
    const ev = await this.openEviction();
    if (!ev) return { step, ok: false, text: 'No open eviction in RM' };
    if (Object.entries(fields).every(([k, v]) => d10(ev[k]) === d10(v) || ev[k] === v)) return { step, ok: true, skipped: true, text: 'Already in RM' };
    await this.send(step, 'POST', `Tenants/${this.tid}/Evictions`, [{ ...ev, ...fields }]);
    return { step, ok: true, text: `RM eviction updated (${Object.keys(fields).join(', ')})` };
  }

  /**
   * Closes the eviction with its outcome and, with `noteText`, writes a history note dated the
   * day it closed. Rent Manager keeps its eviction note on the day the eviction started and
   * only amends it, so the close needs a note of its own on the close date (owner, Nov 2026).
   */
  async closeEviction(outcomeNames: string[], noteText?: string | null): Promise<StepResult> {
    const c = await codes(this.rm, this.loc);
    const ev = await this.openEviction();
    if (!ev) return { step: 'close', ok: true, skipped: true, text: 'No open eviction in RM' };
    const oid = closeOutcome(c.outcomes, outcomeNames.map(norm));
    if (oid == null) return { step: 'close', ok: false, text: 'Rent Manager has no eviction outcome to close with in this location (not even Withdrawal): close the eviction there by hand' };
    await this.send('close_eviction', 'POST', `Tenants/${this.tid}/Evictions`, [{ ...ev, IsClosed: true,
      CloseDate: todayNY(), EvictionOutcomeID: oid }]);
    if (noteText) {
      try {
        await this.note_('close_note', ['Eviction', 'Legal', 'Note'], noteText.slice(0, 1000));
        return { step: 'close', ok: true, text: 'RM eviction closed, with a note on today’s date' };
      } catch (e: any) {
        return { step: 'close', ok: false, text: `RM eviction closed, but the closing note was not written: ${String(e?.message ?? e).slice(0, 160)}` };
      }
    }
    return { step: 'close', ok: true, text: 'RM eviction closed' };
  }

  /**
   * Undo of a step, in Rent Manager: puts back what the step's own logged writes changed
   * (`rmUndoPlan`). The eviction is reopened only while it is still the close the portal made,
   * and only when no other eviction is open for the tenant; anything else is left for a person and
   * said. Rent Manager's API cannot delete a history note, so a note records the correction.
   */
  async undoStep(plan: RmUndoPlan, what: string, who: string): Promise<{ rs: StepResult[]; reopened: boolean }> {
    const out: StepResult[] = [];
    let reopened = false;
    if (plan.reopen) {
      out.push(await this.safely('undo_reopen', async () => {
        const step = 'undo_reopen';
        const t = await this.tenant();
        const all = (t?.Evictions ?? []) as any[];
        const ev = all.find((e) => Number(e.EvictionID) === plan.reopen!.evictionId);
        if (!ev) return { step, ok: false, text: `Eviction ${plan.reopen!.evictionId} is not on the tenant in Rent Manager: reopen it by hand` };
        if (ev.IsClosed !== true) return { step, ok: true, skipped: true, text: 'The eviction is already open in Rent Manager' };
        if (plan.reopen!.closedOn && d10(ev.CloseDate) !== plan.reopen!.closedOn) {
          return { step, ok: false, text: `The eviction was closed again in Rent Manager on ${fmtDay(d10(ev.CloseDate))}, after the portal’s close: reopen it by hand if it should be open` };
        }
        const other = all.find((e) => e.IsClosed !== true);
        if (other) return { step, ok: false, text: `Another eviction is open for this tenant in Rent Manager (started ${fmtDay(d10(other.StartDate))}): the portal did not reopen the one it closed` };
        // An open eviction carries no outcome (-1) and the empty date, as Rent Manager keeps it.
        await this.send(step, 'POST', `Tenants/${this.tid}/Evictions`, [{ ...ev, IsClosed: false,
          CloseDate: '0001-01-01T00:00:00', EvictionOutcomeID: -1 }]);
        reopened = true;
        return { step, ok: true, text: 'RM eviction reopened' };
      }));
    }
    if (plan.lateOff) out.push(await this.safely('undo_late_off', () => this.lateFlag(true)));
    if (plan.recurringToUo.length) {
      out.push(await this.safely('undo_recurring', async () => {
        const c = await codes(this.rm, this.loc);
        const UO = need(c.charges.get('u&o'), 'Charge type U&O', this.loc);
        const recs = await this.rm.getAll(`Tenants/${this.tid}/RecurringCharges`, this.loc, {});
        const back = recs.filter((r) => plan.recurringToUo.includes(Number(r.RecurringChargeID)) && Number(r.ChargeTypeID) !== UO);
        for (const r of back) await this.send('undo_recurring', 'POST', 'RecurringCharges', [{ ...r, ChargeTypeID: UO }]);
        return { step: 'undo_recurring', ok: true, skipped: back.length === 0,
          text: back.length ? `${back.length} recurring charge(s) back to U&O` : 'Recurring charge already U&O' };
      }));
    }
    if (out.length) {
      out.push(await this.safely('undo_note', async () => {
        const did = out.filter((r) => r.ok && !r.skipped).map((r) => r.text.replace(/^RM /, '')).join('; ');
        await this.note_('undo_note', ['Eviction', 'Legal', 'Note'], `Undone in the Nova portal on ${fmtDay(todayNY())} by ${who}: “${what.slice(0, 300)}”.`
          + `${did ? ` Put back: ${did}.` : ''} Earlier notes about that step no longer apply.`);
        return { step: 'undo_note', ok: true, text: 'Correction note written in Rent Manager' };
      }));
    }
    return { rs: out, reopened };
  }

  /* ---------------------------------------------- 3. attorney prep / restore */

  async attorneyPrep(): Promise<StepResult[]> {
    const out: StepResult[] = [];
    const c = await codes(this.rm, this.loc);
    const since = this.c.issued_on ?? this.c.approved_on;
    const LC = need(c.charges.get('lc'), 'Charge type LC', this.loc);
    const RC = need(c.charges.get('rc'), 'Charge type RC', this.loc);
    const UO = need(c.charges.get('u&o'), 'Charge type U&O', this.loc);

    const charges = await this.rm.getAll('Charges', this.loc, {
      filters: `AccountID,eq,${this.tid};TransactionDate,ge,${since}`, embeds: 'Allocations' });
    /* Late fees since the NTQ: removed when no payment was put against them. Rent Manager applies a
       tenant's prepaid credit to a new charge by itself (a "PrepayAllocation"); that is not the
       tenant paying the fee, so it does not keep the fee. The Nov 2026 test (NTQ Nov 17, late fee
       Nov 20 covered by credit left from an earlier payment) kept the fee because of it. Deleting
       the fee frees the credit again. A fee a payment was applied to is left for a person. */
    const late = charges.filter((x) => Number(x.ChargeTypeID) === LC && d10(x.TransactionDate)! > since);
    const stuck: string[] = [];
    for (const x of late) {
      if (keepsLateFee(x)) { stuck.push(`${fmtDay(d10(x.TransactionDate))} $${x.Amount}`); continue; }
      try { await this.send('remove_late_fee', 'DELETE', `Charges/${x.ID ?? x.ChargeID}`); }
      catch (e: any) { stuck.push(`${fmtDay(d10(x.TransactionDate))} $${x.Amount} (Rent Manager refused: ${String(e?.message ?? e).slice(0, 100)})`); }
    }
    out.push({ step: 'late_removed', ok: stuck.length === 0,
      text: late.length ? `${late.length - stuck.length} late fee(s) removed${stuck.length ? `; paid against, left for you: ${stuck.join(', ')}` : ''}` : 'No late fees since the NTQ' });

    /* Rent charged since the NTQ becomes U&O. A charge dated before the property's last management
       fee is refused by Rent Manager until overridden: the change moves income between two income
       types and leaves the gross the fee was worked out on as it was, so the portal overrides it
       (owner, Nov 2026). Until Nov 24 2026 one refused charge (170-7D in SBM, 11-C8 in Nova South)
       threw, and every step after it (the other charges, the recurring rent, switching late fees
       off, the note) never ran, while the late fees were already gone. Each step now runs on its
       own and says what it could not do. */
    const rent = charges.filter((x) => Number(x.ChargeTypeID) === RC);
    const refused: string[] = [];
    for (const x of rent) {
      const body = [{ ...x, ChargeTypeID: UO, ...(c.glOf.get(UO) ? { AccrualCreditID: c.glOf.get(UO) } : {}) }];
      try { await this.sendOverridingFee('rent_to_uo', 'Charges', body); }
      catch (e: any) { refused.push(`${fmtDay(d10(x.TransactionDate))} $${x.Amount} (${feeWords(e)})`); }
    }
    out.push({ step: 'rent_to_uo', ok: refused.length === 0, text: !rent.length ? 'No rent charges to change'
      : `${rent.length - refused.length} of ${rent.length} rent charge(s) changed to U&O${refused.length ? `; change these by hand in Rent Manager: ${refused.join(', ')}` : ''}` });

    out.push(await this.safely('recurring_uo', () => this.recurring(RC, UO, 'recurring_uo')));
    out.push(await this.safely('late_off', () => this.lateFlag(true)));
    out.push(await this.safely('attorney_prep_note', async () => {
      await this.note_('attorney_prep_note', ['Eviction', 'Legal ', 'Legal', 'Note'],
        'Sent to the attorney from the Nova portal: rent changed to U&O, late fees removed since the NTQ and switched off.'
        + (refused.length ? ` Not changed by the portal (to do by hand): ${refused.join(', ')}.` : ''));
      return { step: 'attorney_prep_note', ok: true, text: 'Note written in Rent Manager' };
    }));
    return out;
  }

  /** A step that may fail without stopping the ones after it: its failure is said, not thrown. */
  private async safely(step: string, fn: () => Promise<StepResult>): Promise<StepResult> {
    try { return await fn(); }
    catch (e: any) { return { step, ok: false, text: `${step.replace(/_/g, ' ')}: ${String(e?.message ?? e).slice(0, 200)}` }; }
  }

  /** A charge change, sent again with Rent Manager's management-fee override when it raises that warning. */
  private async sendOverridingFee(step: string, path: string, body: unknown) {
    try { return await this.send(step, 'POST', path, body); }
    catch (e: any) {
      const opt = rmManagementFeeOverride();
      if (!(e instanceof RmError) || !e.managementFee || !opt) throw e;
      return this.send(step, 'POST', path, body, opt);
    }
  }

  async restore(): Promise<StepResult[]> {
    const c = await codes(this.rm, this.loc);
    const RC = need(c.charges.get('rc'), 'Charge type RC', this.loc);
    const UO = need(c.charges.get('u&o'), 'Charge type U&O', this.loc);
    const out = [await this.recurring(UO, RC, 'recurring_back'), await this.lateFlag(false)];
    await this.note_('restore_note', ['Note'], 'Case finished: recurring rent and late fees put back from the Nova portal.');
    return out;
  }

  /**
   * A test case on the test tenant, taken back out of Rent Manager: the NTQ
   * fee removed, rent charges the portal turned into U&O changed back, the
   * recurring rent and late fees put back, and the eviction closed (Rent
   * Manager's API cannot delete an eviction or a history note).
   */
  async undoTest(writes: { step: string; ok: boolean; response: any }[]): Promise<StepResult[]> {
    const out: StepResult[] = [];
    const c = await codes(this.rm, this.loc);
    const RC = c.charges.get('rc'); const UO = c.charges.get('u&o');
    const ids = (step: string) => writes.filter((w) => w.ok && w.step === step)
      .flatMap((w) => (Array.isArray(w.response) ? w.response : [w.response]).map((r: any) => Number(r?.ChargeID ?? r?.ID)).filter(Boolean));
    for (const id of ids('ntq_fee')) {
      try { await this.send('test_undo_fee', 'DELETE', `Charges/${id}`); out.push({ step: 'fee', ok: true, text: `NTQ fee charge ${id} removed` }); }
      catch (e: any) { out.push({ step: 'fee', ok: false, text: `NTQ fee ${id}: ${String(e?.message ?? e)}` }); }
    }
    const uo = ids('rent_to_uo');
    if (uo.length && RC) {
      const charges = await this.rm.getAll('Charges', this.loc, { filters: `AccountID,eq,${this.tid}` });
      for (const x of charges.filter((x) => uo.includes(Number(x.ID ?? x.ChargeID)) && Number(x.ChargeTypeID) === UO)) {
        await this.sendOverridingFee('test_undo_uo', 'Charges', [{ ...x, ChargeTypeID: RC, ...(c.glOf.get(RC) ? { AccrualCreditID: c.glOf.get(RC) } : {}) }]);
      }
      out.push({ step: 'rent', ok: true, text: `${uo.length} rent charge(s) back from U&O` });
    }
    if (RC && UO) out.push(await this.recurring(UO, RC, 'test_undo_recurring'));
    out.push(await this.lateFlag(false));
    out.push(await this.closeEviction(['withdraw'], null));
    return out;
  }

  /**
   * The NTQ fee the portal posted, taken off again: a case that turned out to be an attorney intake
   * is billed the attorney's NTQ, not Nova's (owner, Nov 2026: Lorna Jessup, 50-N412). Only the
   * charges the portal itself posted (from its own write log), and only while nothing was paid
   * against them; anything else is left for a person and said.
   */
  async removeNtqFee(writes: { step: string; ok: boolean; response: any }[]): Promise<StepResult> {
    const ids = writes.filter((w) => w.ok && w.step === 'ntq_fee')
      .flatMap((w) => (Array.isArray(w.response) ? w.response : [w.response]).map((r: any) => Number(r?.ChargeID ?? r?.ID)).filter(Boolean));
    if (!ids.length) return { step: 'ntq_fee_removed', ok: true, skipped: true, text: 'No NTQ fee posted by the portal' };
    const left: string[] = []; let removed = 0;
    for (const id of ids) {
      const r = await this.rm.request('GET', `Charges/${id}`, { locationId: this.loc, query: { fields: 'ID,AccountID,Amount,AmountAllocated' } }).catch(() => null);
      const x = Array.isArray(r?.data) ? r!.data[0] : r?.data;
      if (!x) continue; // already gone
      if (Number(x.AccountID) !== this.tid) { left.push(`#${id} (not this tenant's)`); continue; }
      if (Number(x.AmountAllocated ?? 0) > 0) { left.push(`${money(x.Amount)} (a payment was applied to it)`); continue; }
      try { await this.send('ntq_fee_removed', 'DELETE', `Charges/${id}`); removed++; }
      catch (e: any) { left.push(`${money(x.Amount)} (${String(e?.message ?? e).slice(0, 100)})`); }
    }
    return { step: 'ntq_fee_removed', ok: left.length === 0,
      text: `${removed ? `NTQ fee removed (${removed})` : 'No NTQ fee left to remove'}${left.length ? `; remove by hand in Rent Manager: ${left.join(', ')}` : ''}` };
  }

  /* ------------------------------------------------ the stipulation's close-out invoice */

  /**
   * The close-out charge on the tenant's ledger, the way the office has posted it by hand (owner,
   * Dec 1 2026): the location's Legal Fee charge type, dated the day the stipulation ends, with the
   * comment "Stipulation - Close out invoice". Found by the ID the portal kept, or else one a person
   * already entered (its comment says "close out", dated on or after the stipulation), so it is never
   * posted twice. A new stipulation edits the charge already there instead of adding another (owner).
   * The charge type is this location's own, looked up by name: never carried over from another.
   */
  async closeOutCharge(amount: number, on: string, opts: { chargeId?: number | null; since?: string | null } = {}):
    Promise<StepResult & { chargeId?: number }> {
    const step = 'close_out';
    const x = await this.closeOutOnLedger(opts.chargeId, opts.since);
    const cents = (n: any) => Math.round(Number(n ?? 0) * 100);
    if (x) {
      const id = Number(x.ID ?? x.ChargeID);
      if (cents(x.Amount) === cents(amount) && d10(x.TransactionDate) === on) {
        return { step, ok: true, skipped: true, chargeId: id, text: `Close-out invoice already on the ledger: ${money(amount)} on ${fmtDay(on)}` };
      }
      if (Number(x.AmountAllocated ?? 0) > 0) {
        return { step, ok: false, chargeId: id, text: `The close-out invoice (${money(x.Amount)}, ${fmtDay(d10(x.TransactionDate))}) has a payment applied to it: change it by hand in Rent Manager to ${money(amount)} on ${fmtDay(on)}` };
      }
      const { AmountAllocated: _paid, ...charge } = x; // read-only in Rent Manager: not sent back
      await this.sendOverridingFee('close_out_edit', 'Charges', [{ ...charge, Amount: amount, TransactionDate: on }]);
      return { step, ok: true, chargeId: id, text: `Close-out invoice changed to ${money(amount)} on ${fmtDay(on)} (was ${money(x.Amount)} on ${fmtDay(d10(x.TransactionDate))})` };
    }
    const c = await codes(this.rm, this.loc);
    // By description: the code is LEGAL in Nova South and Carriage-Regency, LGF in SBM; each is "Legal Fee".
    const type = c.chargeDescs.get('legal fee') ?? [...c.chargeDescs].find(([k]) => k.includes('legal fee'))?.[1];
    if (type == null) throw new RmError(`No Legal Fee charge type was found in Rent Manager location ${this.loc}.`);
    const t = await this.tenant();
    const r = await this.send('close_out_post', 'POST', 'Charges', [{ AccountID: this.tid, AccountType: 'Customer', ChargeTypeID: type,
      Amount: amount, TransactionDate: on, Comment: 'Stipulation - Close out invoice', ...this.unitOf(t) }]);
    const id = Number((Array.isArray(r) ? r[0] : r)?.ChargeID ?? (Array.isArray(r) ? r[0] : r)?.ID) || undefined;
    return { step, ok: true, chargeId: id, text: `Close-out invoice of ${money(amount)} posted for ${fmtDay(on)}` };
  }

  /**
   * The close-out charge removed when the tenant is evicted after a non-compliance (owner, Dec 1
   * 2026): the stipulation was broken, so its close-out invoice is not owed. Only that charge, on
   * this tenant, and only while nothing was paid against it; anything else is left for a person.
   */
  async removeCloseOut(opts: { chargeId?: number | null; since?: string | null } = {}): Promise<StepResult> {
    const step = 'close_out_removed';
    const x = await this.closeOutOnLedger(opts.chargeId, opts.since);
    if (!x) return { step, ok: true, skipped: true, text: 'No close-out invoice on the ledger to remove' };
    if (Number(x.AmountAllocated ?? 0) > 0) return { step, ok: false, text: `The close-out invoice (${money(x.Amount)}) has a payment applied to it: remove it by hand in Rent Manager` };
    await this.send(step, 'DELETE', `Charges/${x.ID ?? x.ChargeID}`);
    return { step, ok: true, text: `Close-out invoice of ${money(x.Amount)} (${fmtDay(d10(x.TransactionDate))}) removed from the ledger` };
  }

  /** The tenant's close-out charge: by the ID kept, else the newest with "close out" in its comment, since the stipulation. */
  private async closeOutOnLedger(chargeId?: number | null, since?: string | null): Promise<any | null> {
    const FIELDS = 'ID,AccountID,AccountType,ChargeTypeID,Amount,AmountAllocated,TransactionDate,Comment,PropertyID,UnitID';
    if (chargeId) {
      const r = await this.rm.request('GET', `Charges/${chargeId}`, { locationId: this.loc, query: { fields: FIELDS } }).catch(() => null);
      const x = Array.isArray(r?.data) ? r!.data[0] : r?.data;
      if (x && Number(x.AccountID) === this.tid) return x;
    }
    const list = await this.rm.getAll('Charges', this.loc, { fields: FIELDS,
      filters: `AccountID,eq,${this.tid};Comment,ct,close out${since ? `;TransactionDate,ge,${since}` : ''}` });
    return list.filter((x: any) => Number(x.AccountID) === this.tid)
      .sort((a: any, b: any) => String(b.TransactionDate).localeCompare(String(a.TransactionDate)))[0] ?? null;
  }

  private async recurring(from: number, to: number, step: string): Promise<StepResult> {
    const today = todayNY();
    const recs = await this.rm.getAll(`Tenants/${this.tid}/RecurringCharges`, this.loc, {});
    const live = recs.filter((r) => Number(r.ChargeTypeID) === from
      && (!r.FromDate || d10(r.FromDate)! <= today) && (!r.ToDate || d10(r.ToDate)! >= today));
    for (const r of live) await this.send(step, 'POST', 'RecurringCharges', [{ ...r, ChargeTypeID: to }]);
    return { step, ok: true, skipped: live.length === 0, text: live.length ? `${live.length} recurring charge(s) changed` : 'Recurring charge already right' };
  }

  private async lateFlag(off: boolean): Promise<StepResult> {
    const step = off ? 'late_off' : 'late_on';
    // The flag is not in the default read: ask for it by name. The whole default record is
    // what goes back (Rent Manager refuses a partial tenant) — proven on the test tenant to
    // leave contacts, leases and the other flags as they were.
    const f = await this.rm.request('GET', `Tenants/${this.tid}`, { locationId: this.loc, query: { fields: 'TenantID,DoNotChargeLateFees' } });
    const now = Boolean((Array.isArray(f.data) ? f.data[0] : f.data)?.DoNotChargeLateFees);
    if (now === off) return { step, ok: true, skipped: true, text: off ? 'Late fees already off' : 'Late fees already on' };
    const r = await this.rm.request('GET', `Tenants/${this.tid}`, { locationId: this.loc });
    const { LocationID, Location, CreateDate, UpdateDate, CreateUserID, UpdateUserID, LastNameFirstName, ...rec } =
      (Array.isArray(r.data) ? r.data[0] : r.data) ?? {};
    if (!rec.TenantID || !rec.LastName) throw new RmError('Could not read the tenant record to change late fees.');
    await this.send(step, 'POST', 'Tenants', [{ ...rec, DoNotChargeLateFees: off }]);
    return { step, ok: true, text: off ? 'Late fees switched off' : 'Late fees switched back on' };
  }

  /* -------------------------------------------------- 4. reinstatement */

  async reinstatementLetter(s: { reinstatement_template_name: string }, since: string): Promise<StepResult> {
    return this.letter('reinstatement_letter', since, /reinstat|reciss/i, s.reinstatement_template_name);
  }
}

/** Why a charge change was refused, in words: the management-fee lock names the fee's date. */
export function feeWords(e: any): string {
  if (e?.managementFee) {
    const on = String(e?.body?.DeveloperMessage ?? e?.message ?? '').match(/posted for this property was on ([\d/]+)/)?.[1];
    return `Rent Manager's management-fee lock${on ? `, last fee ${on}` : ''}`;
  }
  return String(e?.message ?? e).replace(/^Rent Manager returned HTTP \d+ for \w+ \S+:?\s*/, '').slice(0, 100) || 'refused';
}

function trim(v: any) {
  if (v == null) return null;
  const s = JSON.stringify(v);
  return s.length > 4000 ? { truncated: s.slice(0, 4000) } : v;
}
