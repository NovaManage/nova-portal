'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { ScopeItem } from '@/lib/permission-actions';
import { PAGES } from '@/lib/permissions/pages';
import { Alert, Badge, Card, CardBody, CardHead, Icon, Seg } from '@/components/ui';

const and = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0] ?? '');
/** The pages a limit closes (they show every property at once), named once for the hint below. */
const CLOSED = and(PAGES.filter((p) => p.limitedCap === 'none').map((p) => p.label));
/** The pages a limit cuts down to their own properties' part. */
const PART = and(PAGES.filter((p) => p.limitedCap === 'part').map((p) => p.label));

export type ScopeChoices = {
  properties: { id: string; name: string; active: boolean | null; parent_property_id: string | null }[];
  groups: { id: string; name: string; kind: string; active: boolean | null }[];
  locations: { id: number; name: string; confirmed: number; total: number }[];
};

const same = (a: ScopeItem, b: ScopeItem) => a.kind === b.kind && String(a.ref) === String(b.ref);

/** "2 Rent Manager locations, 1 portfolio": what a limit is made of, in a few words. */
export function describeScope(items: ScopeItem[], choices: ScopeChoices): string {
  if (!items.length) return 'All properties';
  const n = (k: ScopeItem['kind']) => items.filter((i) => i.kind === k).length;
  const name = (i: ScopeItem) => i.kind === 'rm_location'
    ? choices.locations.find((l) => String(l.id) === String(i.ref))?.name
    : i.kind === 'group' ? choices.groups.find((g) => g.id === i.ref)?.name
    : choices.properties.find((p) => p.id === i.ref)?.name;
  if (items.length <= 2) return `Only ${items.map((i) => name(i) ?? 'a removed entry').join(' and ')}`;
  const parts = [
    n('rm_location') && `${n('rm_location')} Rent Manager location${n('rm_location') === 1 ? '' : 's'}`,
    n('group') && `${n('group')} portfolio${n('group') === 1 ? '' : 's'} or group${n('group') === 1 ? '' : 's'}`,
    n('property') && `${n('property')} propert${n('property') === 1 ? 'y' : 'ies'}`,
  ].filter(Boolean);
  return `Only ${parts.join(', ')}`;
}

/**
 * Which properties this person sees. "All properties" is the default; "Only some" lists
 * Rent Manager locations, portfolios and groups, and single properties to tick. What is
 * ticked is part of the draft like every other change.
 */
export default function PropertyScope({ value, saved, choices, readOnly, onChange }: {
  value: ScopeItem[]; saved: ScopeItem[]; choices: ScopeChoices; readOnly: boolean;
  onChange: (next: ScopeItem[], limited: boolean) => void;
}) {
  // "Only some" with nothing ticked yet is a state of the page, not something that can be saved.
  const [limitedOpen, setLimitedOpen] = useState(saved.length > 0);
  const limited = value.length > 0 || limitedOpen;
  const [find, setFind] = useState('');
  const has = (it: ScopeItem) => value.some((v) => same(v, it));
  const toggle = (it: ScopeItem) =>
    onChange(has(it) ? value.filter((v) => !same(v, it)) : [...value, it], true);

  const q = find.trim().toLowerCase();
  const props = choices.properties.filter((p) => !q || p.name.toLowerCase().includes(q));
  const changed = value.length !== saved.length || value.some((v) => !saved.some((s) => same(s, v)));

  const choose = (k: 'all' | 'some') => {
    if (readOnly) return;
    if (k === 'all') { setLimitedOpen(false); onChange([], false); } else { setLimitedOpen(true); onChange(value, true); }
  };

  return (
    <Card aria-labelledby="perm-scope-h">
      <CardHead id="perm-scope-h" title={<>Properties {changed && <Badge tone="warn">Changed</Badge>}</>}
        sub={limited ? 'They see records only at what is ticked, in every module.' : 'They see records at every property, in every module they can open.'}
        actions={<Seg label="Which properties they see" value={limited ? 'some' : 'all'} onChange={choose}
          items={[{ key: 'all', label: 'All properties' }, { key: 'some', label: 'Only some' }]} />} />
      {limited && (
        <CardBody>
          <div className="n-stack">
            <div className="n-sub n-measure n-prose">
              A record whose property isn&rsquo;t tied on the <Link href="/users/properties">property list</Link> is hidden from them.
              {PART && <> While limited they see only their properties&rsquo; part of {PART}, and can&rsquo;t change them.</>}
              {CLOSED && <> They can&rsquo;t open {CLOSED}: those show every property at once and can&rsquo;t yet show
                only their part.</>} Settings that apply to every property they can see but not change.
            </div>
            {value.length === 0 && <Alert tone="warn" role="status">Tick at least one, or they would see no records at all.</Alert>}
            {/* One column, like the rest of Permissions (owner, Nov 2026: never side by side): locations,
                then portfolios, then the single properties, the long list, in columns of checkboxes. */}
            <div className="n-stack">
              <fieldset className="n-stack tight n-fieldset" disabled={readOnly}>
                <legend className="n-strong">Rent Manager locations</legend>
                <span className="n-sub">Every property in the location, now and added later.</span>
                {choices.locations.length === 0 && <span className="n-sub">None yet. Read the property list first.</span>}
                {choices.locations.map((l) => (
                  <label key={l.id} className="n-check">
                    <input type="checkbox" checked={has({ kind: 'rm_location', ref: String(l.id) })}
                      onChange={() => toggle({ kind: 'rm_location', ref: String(l.id) })} />
                    <span>{l.name}<span className="n-sub">&nbsp;· {l.total} propert{l.total === 1 ? 'y' : 'ies'}{l.confirmed < l.total ? `, ${l.confirmed} in the portal yet` : ''}</span></span>
                  </label>
                ))}
              </fieldset>
              <fieldset className="n-stack tight n-fieldset" disabled={readOnly}>
                <legend className="n-strong">Portfolios and groups</legend>
                <span className="n-sub">Each member, and the buildings under it.</span>
                {choices.groups.length === 0 && <span className="n-sub">No portfolios or groups yet.</span>}
                {choices.groups.map((g) => (
                  <label key={g.id} className="n-check">
                    <input type="checkbox" checked={has({ kind: 'group', ref: g.id })}
                      onChange={() => toggle({ kind: 'group', ref: g.id })} />
                    <span>{g.name}<span className="n-sub">&nbsp;· {g.kind === 'location' ? 'Location group' : 'Portfolio'}{g.active === false ? ', inactive' : ''}</span></span>
                  </label>
                ))}
              </fieldset>
            </div>
            <fieldset className="n-stack tight n-fieldset" disabled={readOnly}>
                <legend className="n-strong">Single properties</legend>
                <div className="n-search">
                  <Icon name="search" />
                  <input className="n-input sm" type="search" placeholder="Find a property" value={find} aria-label="Find a property"
                    onChange={(e) => setFind(e.target.value)} />
                </div>
                <div className="n-checkcols">
                  {props.map((p) => (
                    <label key={p.id} className="n-check">
                      <input type="checkbox" checked={has({ kind: 'property', ref: p.id })}
                        onChange={() => toggle({ kind: 'property', ref: p.id })} />
                      <span>{p.name}{p.active === false && <span className="n-sub">&nbsp;· inactive</span>}</span>
                    </label>
                  ))}
                </div>
                {!props.length && <span className="n-sub">No property matches &ldquo;{find}&rdquo;.</span>}
            </fieldset>
          </div>
        </CardBody>
      )}
    </Card>
  );
}
