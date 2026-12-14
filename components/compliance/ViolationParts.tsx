'use client';

import type { ItemInput } from '@/lib/compliance-violations-actions';
import type { Stage } from '@/lib/compliance-violations-core';
import { Field, Seg, type Tone } from '@/components/ui';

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
      <Field label="Whose">
        <Seg label="Whose" value={i.responsible} onChange={(k) => set({ responsible: k })}
          items={[{ key: 'owner', label: 'Ours' }, { key: 'tenant', label: 'The tenant’s' }, { key: 'both', label: 'Both' }]} />
      </Field>
      <Field label="Due" htmlFor={`${idPrefix}-due`} optional><input id={`${idPrefix}-due`} type="date" className="n-input" value={i.due_on ?? ''} onChange={(e) => set({ due_on: e.target.value || null })} /></Field>
    </div>
    <Field label="A repair, or paperwork for the office" hint="Paperwork is a certificate or form to send; it goes on no work order.">
      <Seg label="A repair, or paperwork" value={i.paperwork ? 'paper' : 'repair'} onChange={(k) => set({ paperwork: k === 'paper' })}
        items={[{ key: 'repair', label: 'A repair' }, { key: 'paper', label: 'Paperwork' }]} />
    </Field>
  </div>;
}

