'use client';

import MultiSelect from './MultiSelect';

/**
 * A property choice in a form, from the one property foundation (`pickerChoices` and `levelChoices`,
 * lib/property-foundation.ts). `parent` is the choice above it (a building's Rent Manager property);
 * `level` marks a level, offered as a property group outside Insurance (owner, Dec 16 2026: Carriage Condo,
 * Forest & Hawthorne and the like are properties only for Insurance, a group everywhere else).
 */
export type PropertyChoice = { id: string; name: string; depth?: number; parent?: string | null; short?: string; level?: boolean };

/**
 * Choose properties in a form: Rent Manager properties with their buildings folded in (ticking a property
 * takes its buildings; with it unticked, any of its buildings can be ticked alone), and beside it the
 * property groups (levels) when there are any. Both lists fill one value of property ids, as the record keeps it.
 */
export default function PropertyPicker({ choices, value, onChange, id, label = 'Properties', disabled }: {
  choices: PropertyChoice[];
  value: string[];
  onChange: (v: string[]) => void;
  /** The property list's id, for a Field's label; the group list's is `${id}-groups`. */
  id?: string;
  label?: string;
  disabled?: boolean;
}) {
  const props = choices.filter((c) => !c.level);
  const levels = choices.filter((c) => c.level);
  const isLevel = new Set(levels.map((c) => c.id));
  const mine = value.filter((v) => !isLevel.has(v));
  const theirs = value.filter((v) => isLevel.has(v));
  return (
    <div className="n-stack tight">
      <MultiSelect id={id} form noAll disabled={disabled} label={label} all="None chosen" noun="properties" value={mine}
        onChange={(v) => onChange([...v, ...theirs])}
        items={props.map((c) => ({ key: c.id, label: c.name, depth: c.depth, short: c.short, parent: c.parent ?? null }))} />
      {levels.length > 0 && (
        <MultiSelect id={id ? `${id}-groups` : undefined} form noAll disabled={disabled} label={`${label}: property groups`} all="No property group"
          noun="property groups" value={theirs} onChange={(v) => onChange([...mine, ...v])}
          items={levels.map((c) => ({ key: c.id, label: c.name }))} />
      )}
    </div>
  );
}

/**
 * Choose one property in a form: a select of Rent Manager properties, each building under its property,
 * and the property groups (levels) after them. `none` is the empty choice's words ("Not tied yet").
 */
export function PropertySelect({ choices, value, onChange, id, label, none, disabled }: {
  choices: PropertyChoice[];
  value: string | null;
  onChange: (v: string | null) => void;
  id?: string;
  /** For a screen reader, when there is no Field label. */
  label?: string;
  none?: string;
  disabled?: boolean;
}) {
  const props = choices.filter((c) => !c.level);
  const levels = choices.filter((c) => c.level);
  return (
    <select id={id} className="n-select" aria-label={label} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      {none != null && <option value="">{none}</option>}
      {levels.length ? <optgroup label="Properties">{props.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
        : props.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      {levels.length > 0 && <optgroup label="Property groups">{levels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
    </select>
  );
}
