'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, DL, Field, MultiSelect, Switch, fmtDate } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { saveListing, type ListingFrom } from '@/lib/unit-listing-actions';
import type { BrokerChoice, BrokerShare, Listing } from '@/lib/unit-listing';

/**
 * Listing a unit for leasing, in a unit's drawer on the make-ready board or Move-outs, and on Leasing's unit drawer
 * (owner, Dec 29 2026: the people turning the unit "say this unit is ready to be leased out and the leasing team would
 * pick up from there"). Listed or not, which outside brokers see it, and whether they may offer Nova's specials. Anyone
 * who sees the unit sees how it is listed; changing it needs `canList`.
 *
 * No checkboxes (owner, Dec 30 2026: "I don't like checkboxes for options"): switches for yes-or-no, and the brokers in
 * one drop-down with Select all and Select none. Every broker chosen is saved as "every broker", which takes in brokers
 * added later too; none chosen, as none. A reserved unit's renter and move-in are shown on their own, above (`ReservedNotice`).
 */
export default function ListingSection({ listing, brokers, where, canList, id = 'listing', bare = false }: {
  listing: Listing | null; brokers: BrokerChoice[]; where: ListingFrom; canList: boolean; id?: string;
  /** Without its own heading and reserved notice: the drawer gives both (`ReservedNotice`). */
  bare?: boolean;
}) {
  const { run, busy } = useRun();
  const [editing, setEditing] = useState(false);
  const [offer, setOffer] = useState(listing?.offer ?? true);
  const [chosen, setChosen] = useState<string[]>(chosenOf(listing, brokers));
  // The brokers who may offer Nova's specials, among those who see it (owner, Dec 30 2026: "allow our specials per broker").
  const [deals, setDeals] = useState<string[]>(dealsOf(listing, chosenOf(listing, brokers)));
  /* Follows the stored listing when it changes (by its values: the pages build a new object on every render), never
     while it is being changed. */
  const stored = JSON.stringify([listing?.offer, listing?.share, listing?.brokerIds, listing?.specials, listing?.specialsIds, brokers.map((b) => b.id)]);
  const fromStored = () => { setOffer(listing?.offer ?? true); setChosen(chosenOf(listing, brokers)); setDeals(dealsOf(listing, chosenOf(listing, brokers))); };
  useEffect(() => {
    if (!editing) fromStored();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored]);

  const head = bare ? null : <h3 id={`${id}-h`} className="n-h3">Leasing</h3>;
  if (!listing) {
    return (
      <section className="n-stack tight" aria-labelledby={bare ? undefined : `${id}-h`} aria-label={bare ? 'Leasing' : undefined}>
        {head}
        <p className="n-sub n-m0">Leasing hasn’t read this unit from Rent Manager yet, so it can’t be listed from here. It can once the next units read finds it.</p>
      </section>);
  }
  const share: BrokerShare = !chosen.length ? 'none' : brokers.length && chosen.length === brokers.length ? 'all' : 'some';
  const dealing = deals.filter((d) => chosen.includes(d));
  const pickBrokers = (next: string[]) => {
    // A broker newly chosen may not offer the specials until chosen for them too; one taken off loses them.
    setChosen(next); setDeals((d) => d.filter((x) => next.includes(x)));
  };
  const save = () => run(() => saveListing(where, { offer, share, brokerIds: share === 'some' ? chosen : [], specialsIds: share === 'none' ? [] : dealing }))
    .then(({ ok }) => { if (ok) setEditing(false); });

  return (
    <section className="n-stack tight" aria-labelledby={bare ? undefined : `${id}-h`} aria-label={bare ? 'Leasing' : undefined}>
      {(head || (canList && !editing)) && <div className="n-row between">
        {head ?? <span />}
        {canList && !editing && <Button size="sm" onClick={() => setEditing(true)}>Change the listing</Button>}
      </div>}
      {!bare && <ReservedNotice listing={listing} />}
      {!editing ? (
        /* Shown from what was saved here, not from the page's data, which catches up a moment later: the old value
           showing after a save read as if it hadn't taken (owner, Dec 30 2026). */
        <DL items={[
          { label: 'Listed', value: offer ? 'Yes: the leasing team offers it to renters' : 'No: held back' },
          { label: 'Outside brokers', value: offer ? brokerWords({ share, brokerIds: chosen }, brokers) : 'None while it isn’t listed' },
          offer && share !== 'none' ? { label: 'May offer our specials', value: specialsWords(dealing, chosen, brokers) } : null,
        ]} />
      ) : (
        <div className="n-stack tight">
          <Field label="Listed for leasing" htmlFor={`${id}-offer`} hint="On: the leasing team offers it to renters once it is vacant.">
            <Switch id={`${id}-offer`} on={offer} onChange={setOffer} label="Listed for leasing" />
          </Field>
          <Field label="Outside brokers who see it" htmlFor={`${id}-brokers`}
            hint={brokers.length ? 'Brokers see it only while it is listed, vacant and not reserved. Choosing every broker takes in brokers added later too.'
              : 'No outside brokers yet: a person signed up with the Outside broker role is one, on Leasing › Setup.'}>
            <MultiSelect id={`${id}-brokers`} form noAll bulk label="Outside brokers" all="No broker" noun="brokers" disabled={!offer || !brokers.length}
              value={chosen} onChange={pickBrokers} items={brokers.map((b) => ({ key: b.id, label: b.firm ? `${b.name} (${b.firm})` : b.name }))} />
          </Field>
          {offer && share !== 'none' && (
            <Field label="Brokers who may offer our specials" htmlFor={`${id}-specials`} hint="The others quote the asking rent only. Only brokers who see it can be chosen.">
              <MultiSelect id={`${id}-specials`} form noAll bulk label="Brokers who may offer our specials" all="No broker: asking rent only" noun="brokers"
                value={dealing} onChange={setDeals} items={brokers.filter((b) => chosen.includes(b.id)).map((b) => ({ key: b.id, label: b.firm ? `${b.name} (${b.firm})` : b.name }))} />
            </Field>)}
          <div className="n-row tight">
            <Button onClick={() => { fromStored(); setEditing(false); }}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={() => void save()}>Save the listing</Button>
          </div>
        </div>)}
    </section>
  );
}

/** Who holds a reserved unit and when they move in, on its own so it is seen first (owner, Dec 30 2026: "I did not notice the Reserved notice"). */
export function ReservedNotice({ listing }: { listing: Listing | null }) {
  if (listing?.status !== 'reserved') return null;
  return (
    <Alert tone="warn" title={`Reserved${listing.heldFor ? ` for ${listing.heldFor}` : ''}${listing.moveIn ? `, moving in ${fmtDate(listing.moveIn)}` : ''}`}>
      Reserved in Rent Manager.{listing.moveIn ? ' The unit needs to be ready by the move-in.' : ' No move-in date is set yet.'}
    </Alert>);
}

/** The brokers chosen, as the drop-down holds them: every active broker for "every broker", the chosen ones for "some". */
function chosenOf(listing: Listing | null, brokers: BrokerChoice[]) {
  if (!listing || listing.share === 'none') return [];
  if (listing.share === 'all') return brokers.map((b) => b.id);
  return listing.brokerIds.filter((id) => brokers.some((b) => b.id === id));
}

/** Who may offer the specials, as the drop-down holds them: every broker who sees it, or the chosen ones. */
function dealsOf(listing: Listing | null, seeing: string[]) {
  if (!listing || listing.share === 'none') return [];
  return listing.specials ? seeing : (listing.specialsIds ?? []).filter((b) => seeing.includes(b));
}

/** Who may offer the specials, in words. */
export function specialsWords(dealing: string[], seeing: string[], brokers: BrokerChoice[]) {
  if (!dealing.length) return 'No broker: asking rent only';
  if (seeing.length && dealing.length === seeing.length) return 'Every broker who sees it';
  return brokers.filter((b) => dealing.includes(b.id)).map((b) => b.name).join(', ');
}

/** The brokers in words: none, every one, or their names. */
export function brokerWords(listing: Pick<Listing, 'share' | 'brokerIds'>, brokers: BrokerChoice[]) {
  if (listing.share === 'none') return 'None';
  if (listing.share === 'all') return 'Every broker';
  const names = brokers.filter((b) => listing.brokerIds.includes(b.id)).map((b) => b.name);
  return names.length ? names.join(', ') : 'Chosen brokers (none active now)';
}

/** The board's leasing filter: listed or not, reserved, shared with outside brokers. */
export function leasingMatch(l: Listing | null, pick: string) {
  if (pick === 'listed') return !!l?.offer;
  if (pick === 'not_listed') return !l?.offer;
  if (pick === 'reserved') return l?.status === 'reserved';
  if (pick === 'brokers') return !!l?.offer && l.share !== 'none';
  return true;
}
export const listedSort = (l: Listing | null) => (l?.moveIn ? `0${l.moveIn}` : l?.offer ? '1' : '2');

/** The Listed column: listed or not, and the move-in when the unit is reserved. */
export function ListedCell({ listing: l, today }: { listing: Listing | null; today: string }) {
  return (
    <div className="n-stack tight">
      <span>{l?.offer ? 'Listed' : <span className="n-sub">Not listed</span>}</span>
      {l?.moveIn && <span><Badge tone={l.moveIn <= plusDays(today, 7) ? 'warn' : 'info'}>Move-in {fmtDate(l.moveIn, { year: false })}</Badge></span>}
    </div>);
}

/** The drop-down for the leasing filter, shared by the make-ready board, Move-outs and Units. */
export function LeasingFilter({ value, onChange }: { value: string; onChange: (v: any) => void }) {
  return (
    <select className="n-select" aria-label="Leasing" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Listed or not</option>
      <option value="listed">Listed for leasing</option>
      <option value="not_listed">Not listed</option>
      <option value="reserved">Reserved, with a move-in</option>
      <option value="brokers">Shared with outside brokers</option>
    </select>);
}

const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
