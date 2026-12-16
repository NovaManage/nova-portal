'use client';

import { useState } from 'react';
import { Button, Field } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { createInsuranceProperty } from '@/lib/property-structure-actions';

/**
 * Add a property Insurance covers that Rent Manager doesn't have yet (owner, Dec 15 2026: "Insurance of course
 * needs its own property creations based on what we bind"). It is an Insurance-only property: shown in Insurance,
 * left out of every other module, and tied to its Rent Manager property later on Administration › Properties,
 * keeping the same record, so every policy on it stays. A building of a Rent Manager property is a part instead.
 *
 * The shared action (lib/property-structure-actions) refuses a name or street Rent Manager already has in that
 * location, so a property Rent Manager knows is tied, not made twice.
 *
 * Its own fields and button, not a form, so it can sit inside another form (the new policy).
 */
export default function AddInsuranceProperty({ locations, entities, onAdded, onCancel }: {
  locations: Array<{ id: number; name: string }>;
  entities: Array<{ id: string; name: string }>;
  /** The new property, to pick it straight away. */
  onAdded: (p: { id: string; name: string }) => void;
  onCancel?: () => void;
}) {
  const { run, busy } = useRun();
  const [v, setV] = useState({ name: '', street: '', city: '', state: 'CT', zip: '', location: '', entity: '', units: '' });
  const [err, setErr] = useState<{ field?: string; error: string } | null>(null);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });

  async function add() {
    setErr(null);
    const name = v.name.trim();
    if (!name) { setErr({ field: 'name', error: 'Name the property as it appears on the policy.' }); return; }
    const r: any = await run(() => createInsuranceProperty({
      name, street: v.street.trim() || null, city: v.city.trim() || null, state: v.state.trim() || null, zip: v.zip.trim() || null,
      rmLocationId: v.location ? Number(v.location) : null, entityId: v.entity || null,
      unitCount: v.units ? Number(v.units) : null,
    }));
    if (r.ok) onAdded({ id: r.id, name });
    else if (r.field) setErr({ field: r.field, error: r.error });
  }

  const errOf = (f: string) => (err?.field === f ? err.error : undefined);
  return (
    <div className="n-stack" role="group" aria-label="Add a property Insurance covers">
      <p className="n-sub n-m0">For something Rent Manager doesn't have yet. A building of a Rent Manager property is a part of it instead.</p>
      <Field label="Property" htmlFor="aip-name" error={errOf('name')}>
        <input id="aip-name" className="n-input" value={v.name} onChange={set('name')} placeholder="As it appears on the policy"
          aria-invalid={err?.field === 'name' || undefined} />
      </Field>
      <Field label="Street" htmlFor="aip-street" optional>
        <input id="aip-street" className="n-input" value={v.street} onChange={set('street')} />
      </Field>
      <div className="n-row">
        <Field label="City" htmlFor="aip-city" optional className="n-grow">
          <input id="aip-city" className="n-input" value={v.city} onChange={set('city')} />
        </Field>
        <Field label="State" htmlFor="aip-state">
          <input id="aip-state" className="n-input" value={v.state} onChange={set('state')} size={4} />
        </Field>
        <Field label="Zip" htmlFor="aip-zip" optional>
          <input id="aip-zip" className="n-input" value={v.zip} onChange={set('zip')} size={8} />
        </Field>
      </div>
      <Field label="Rent Manager location" htmlFor="aip-location" error={errOf('rmLocationId')}
        hint="When it is known, the property can only be tied to Rent Manager in that location.">
        <select id="aip-location" className="n-select" value={v.location} onChange={set('location')}>
          <option value="">Not known yet</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </Field>
      <Field label="Owning entity" htmlFor="aip-entity" error={errOf('entityId')}>
        <select id="aip-entity" className="n-select" value={v.entity} onChange={set('entity')}>
          <option value="">Not set yet</option>
          {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </Field>
      <Field label="Units" htmlFor="aip-units" optional>
        <input id="aip-units" className="n-input" inputMode="numeric" value={v.units} onChange={set('units')} size={6} />
      </Field>
      {err && !['name', 'rmLocationId', 'entityId'].includes(err.field ?? '') && <div className="n-error" role="alert">{err.error}</div>}
      <div className="n-row">
        <Button variant="primary" type="button" onClick={add} disabled={busy}>Add the property</Button>
        {onCancel && <Button type="button" onClick={onCancel} disabled={busy}>Cancel</Button>}
      </div>
    </div>
  );
}
