'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { ScopeItem } from '@/lib/permission-actions';
import { PAGES } from '@/lib/permissions/pages';
import {
  Alert, Badge, Card, CardBody, CardHead, Disclosure, Field, MultiSelect, PropertyPicker, Seg, type PropertyChoice,
} from '@/components/ui';

const and = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0] ?? '');
/** The pages a limit closes (they show every property at once), named once for the hint below. */
const CLOSED = and(PAGES.filter((p) => p.limitedCap === 'none').map((p) => p.label));
/** The pages a limit cuts down to their own properties' part. */
const PART = and(PAGES.filter((p) => p.limitedCap === 'part').map((p) => p.label));

/**
 * What a limit can be made of (scope-choices.ts): the properties as the shared picker offers them (from the
 * property foundation, each Rent Manager property with its parts under it), every property group, and the
 * Rent Manager locations with how many of their properties are in the portal.
 */
export type ScopeChoices = {
  properties: PropertyChoice[];
  groups: { id: string; name: string; kind: string | null; active: boolean | null }[];
  locations: { id: number; name: string; confirmed: number; total: number }[];
};

type Kind = ScopeItem['kind'];
const same = (a: ScopeItem, b: ScopeItem) => a.kind === b.kind && String(a.ref) === String(b.ref);

/** "2 Rent Manager locations, 1 portfolio": what a limit is made of, in a few words. */
export function describeScope(items: ScopeItem[], choices: ScopeChoices): string {
  if (!items.length) return 'All properties';
  const n = (k: Kind) => items.filter((i) => i.kind === k).length;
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
 * Which properties this person sees. "All properties" is the default; "Only some" offers the same choices
 * as every other property choice in the portal (owner, Dec 16 2026), each one line that opens a list:
 * Rent Manager locations, portfolios, other groups, and the properties in the shared tree picker, where
 * ticking a Rent Manager property takes its buildings and, with it unticked, a few buildings can be ticked
 * alone. What is ticked is stored as before (perm_scope: a property, a group or a location per row) and is
 * part of the draft like every other change.
 */
export default function PropertyScope({ value, saved, choices, readOnly, onChange }: {
  value: ScopeItem[]; saved: ScopeItem[]; choices: ScopeChoices; readOnly: boolean;
  onChange: (next: ScopeItem[], limited: boolean) => void;
}) {
  // "Only some" with nothing ticked yet is a state of the page, not something that can be saved.
  const [limitedOpen, setLimitedOpen] = useState(saved.length > 0);
  const limited = value.length > 0 || limitedOpen;
  const changed = value.length !== saved.length || value.some((v) => !saved.some((s) => same(s, v)));

  const choose = (k: 'all' | 'some') => {
    if (readOnly) return;
    if (k === 'all') { setLimitedOpen(false); onChange([], false); } else { setLimitedOpen(true); onChange(value, true); }
  };

  const portfolio = new Set(choices.groups.filter((g) => g.kind === 'portfolio').map((g) => g.id));
  const isPortfolio = (ref: string) => portfolio.has(ref);
  /** The refs of one kind of entry (and, for groups, one side: portfolios or the rest). */
  const refs = (kind: Kind, side?: boolean) => value.filter((v) => v.kind === kind && (side === undefined || isPortfolio(v.ref) === side))
    .map((v) => String(v.ref));
  /** One list changed: everything else in the limit stays exactly as it was, an entry the lists don't show included. */
  const put = (kind: Kind, next: string[], side?: boolean) => onChange([
    ...value.filter((v) => !(v.kind === kind && (side === undefined || isPortfolio(v.ref) === side))),
    ...next.map((ref) => ({ kind, ref })),
  ], true);

  const groupItem = (g: ScopeChoices['groups'][number]) => ({ key: g.id, label: `${g.name}${g.active === false ? ' (inactive)' : ''}` });
  const others = choices.groups.filter((g) => !portfolio.has(g.id));

  return (
    <Card aria-labelledby="perm-scope-h">
      <CardHead id="perm-scope-h" title={<>Properties {changed && <Badge tone="warn">Changed</Badge>}</>}
        sub={limited ? 'They see records only at what is chosen below, in every module.' : 'They see records at every property, in every module they can open.'}
        actions={<Seg label="Which properties they see" value={limited ? 'some' : 'all'} onChange={choose} disabled={readOnly}
          items={[{ key: 'all', label: 'All properties' }, { key: 'some', label: 'Only some' }]} />} />
      {limited && (
        <CardBody>
          <div className="n-stack">
            {value.length === 0 && <Alert tone="warn" role="status">Choose at least one, or they would see no records at all.</Alert>}
            {/* One column, like the rest of Permissions (owner, Nov 2026: never side by side); each list is one
                line until opened, so a long property list no longer pushes the page down. */}
            <Field label="Properties" htmlFor="perm-scope-props"
              hint="A Rent Manager property takes its buildings and parts. With it unticked, tick only the buildings they look after.">
              <PropertyPicker id="perm-scope-props" choices={choices.properties} value={refs('property')} disabled={readOnly}
                onChange={(v) => put('property', v)} />
            </Field>
            <Field label="Portfolios" htmlFor="perm-scope-portfolios" hint="Each member, and the buildings under it.">
              {choices.groups.some((g) => portfolio.has(g.id))
                ? <MultiSelect id="perm-scope-portfolios" form noAll disabled={readOnly} label="Portfolios" all="No portfolio" noun="portfolios"
                    value={refs('group', true)} onChange={(v) => put('group', v, true)} items={choices.groups.filter((g) => portfolio.has(g.id)).map(groupItem)} />
                : <span className="n-sub">No portfolios yet.</span>}
            </Field>
            <Field label="Groups" htmlFor="perm-scope-groups" hint="Each member, and the buildings under it.">
              {others.length
                ? <MultiSelect id="perm-scope-groups" form noAll disabled={readOnly} label="Groups" all="No group" noun="groups"
                    value={refs('group', false)} onChange={(v) => put('group', v, false)} items={others.map(groupItem)} />
                : <span className="n-sub">No other groups yet.</span>}
            </Field>
            <Field label="Rent Manager locations" htmlFor="perm-scope-locations" hint="Every property in the location, now and added later.">
              {choices.locations.length
                ? <MultiSelect id="perm-scope-locations" form noAll disabled={readOnly} label="Rent Manager locations" all="No location"
                    noun="locations" value={refs('rm_location')} onChange={(v) => put('rm_location', v)}
                    items={choices.locations.map((l) => ({ key: String(l.id), count: l.total,
                      label: `${l.name}${l.confirmed < l.total ? ` (${l.confirmed} of ${l.total} in the portal yet)` : ''}` }))} />
                : <span className="n-sub">None yet. Read the property list first.</span>}
            </Field>
            <Disclosure summary="What a limit hides">
              <p className="n-sub n-measure n-prose n-m0">
                A record whose property isn&rsquo;t tied on the <Link href="/users/properties">property list</Link> is hidden from them.
                {PART && <> While limited they see only their properties&rsquo; part of {PART}, and can&rsquo;t change them.</>}
                {CLOSED && <> They can&rsquo;t open {CLOSED}: those show every property at once and can&rsquo;t yet show
                  only their part.</>} Settings that apply to every property they can see but not change.
              </p>
            </Disclosure>
          </div>
        </CardBody>
      )}
    </Card>
  );
}
