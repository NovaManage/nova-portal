'use client';

import type { ItemInput } from '@/lib/compliance-violations-actions';
import type { Stage } from '@/lib/compliance-violations-core';
import { Field, type Tone } from '@/components/ui';

/** Compliance › Violations and Section 8: parts the case, the list and the filing screen share. */

export const STAGE_TONE: Record<Stage, Tone> = {
  needs_order: 'warn', work_ordered: 'info', work_done: 'teal', reinspect_requested: 'plum', reinspect_scheduled: 'plum', result_due: 'warn', closed: 'neutral',
};

/** An item's fields: the same on a case and when a letter is filed. */
export function ItemFields({ i, set, idPrefix }: { i: ItemInput; set: (p: Partial<ItemInput>) => void; idPrefix: string }) {
  return <div className="n-stack">
    <Field label="What is wrong" htmlFor={`${idPrefix}-desc`}>
      <textarea id={`${idPrefix}-desc`} className="n-textarea" rows={2} maxLength={1500} value={i.description} onChange={(e) => set({ description: e.target.value })} />
    </Field>
    <div className="n-form-grid">
      <Field label="Where" htmlFor={`${idPrefix}-loc`} optional><input id={`${idPrefix}-loc`} className="n-input" maxLength={120} value={i.location ?? ''} onChange={(e) => set({ location: e.target.value })} /></Field>
      <Field label="Code" htmlFor={`${idPrefix}-code`} optional><input id={`${idPrefix}-code`} className="n-input" maxLength={60} value={i.code ?? ''} onChange={(e) => set({ code: e.target.value })} /></Field>
    </div>
    <Field label="What to do" htmlFor={`${idPrefix}-act`} optional><input id={`${idPrefix}-act`} className="n-input" maxLength={1000} value={i.action ?? ''} onChange={(e) => set({ action: e.target.value })} /></Field>
    <div className="n-form-grid">
      <Field label="Whose" htmlFor={`${idPrefix}-who`}>
        <select id={`${idPrefix}-who`} className="n-select" value={i.responsible} onChange={(e) => set({ responsible: e.target.value as ItemInput['responsible'] })}>
          <option value="owner">Ours</option><option value="tenant">The tenant’s</option><option value="both">Both</option>
        </select>
      </Field>
      <Field label="Due" htmlFor={`${idPrefix}-due`} optional><input id={`${idPrefix}-due`} type="date" className="n-input" value={i.due_on ?? ''} onChange={(e) => set({ due_on: e.target.value || null })} /></Field>
    </div>
    <label className="n-check"><input type="checkbox" checked={!!i.paperwork} onChange={(e) => set({ paperwork: e.target.checked })} />
      <span>Paperwork for the office (a certificate or form to send), not a repair</span></label>
  </div>;
}

