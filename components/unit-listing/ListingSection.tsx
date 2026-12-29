'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, DL, Field, Switch, fmtDate } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { saveListing, type ListingFrom } from '@/lib/unit-listing-actions';
import { SHARE_LABEL, type BrokerChoice, type BrokerShare, type Listing } from '@/lib/unit-listing';

/**
 * Listing a unit for leasing, in a unit's drawer on the make-ready board or Move-outs, and on Leasing's unit drawer
 * (owner, Dec 29 2026: the people turning the unit "say this unit is ready to be leased out and the leasing team would
 * pick up from there"). Offered or held back, which outside brokers see it (none, every one, or those chosen), and
 * whether they may offer Nova's specials. Anyone who sees the unit sees how it is listed; changing it needs `canList`.
 * A reserved unit shows who holds it and the move-in, the deadline for the turn.
 */
export default function ListingSection({ listing, brokers, where, canList, id = 'listing' }: {
  listing: Listing | null; brokers: BrokerChoice[]; where: ListingFrom; canList: boolean; id?: string;
}) {
  const { run, busy } = useRun();
  const [editing, setEditing] = useState(false);
  const [offer, setOffer] = useState(listing?.offer ?? true);
  const [share, setShare] = useState<BrokerShare>(listing?.share ?? 'none');
  const [chosen, setChosen] = useState<Set<string>>(new Set(listing?.brokerIds ?? []));
  const [specials, setSpecials] = useState(listing?.specials ?? false);
  useEffect(() => {
    if (editing) return;
    setOffer(listing?.offer ?? true); setShare(listing?.share ?? 'none'); setChosen(new Set(listing?.brokerIds ?? [])); setSpecials(listing?.specials ?? false);
  }, [listing, editing]);

  const head = <h3 id={`${id}-h`} className="n-h3">Leasing</h3>;
  if (!listing) {
    return (
      <section className="n-stack tight" aria-labelledby={`${id}-h`}>
        {head}
        <p className="n-sub n-m0">Leasing hasn’t read this unit from Rent Manager yet, so it can’t be listed from here. It can once the next units read finds it.</p>
      </section>);
  }
  const names = brokers.filter((b) => listing.brokerIds.includes(b.id)).map((b) => b.name);
  const shareWords = listing.share === 'some' ? (names.length ? names.join(', ') : 'Chosen brokers (none active now)') : SHARE_LABEL[listing.share];
  const toggle = (b: string) => setChosen((x) => { const n = new Set(x); if (n.has(b)) n.delete(b); else n.add(b); return n; });
  const save = () => run(() => saveListing(where, { offer, share, brokerIds: [...chosen], specials })).then(({ ok }) => { if (ok) setEditing(false); });

  return (
    <section className="n-stack tight" aria-labelledby={`${id}-h`}>
      <div className="n-row between">
        {head}
        {canList && !editing && <Button size="sm" onClick={() => setEditing(true)}>Change the listing</Button>}
      </div>
      {listing.status === 'reserved' && (
        <Alert tone="info" title={listing.moveIn ? `Move-in ${fmtDate(listing.moveIn)}` : 'Reserved'}>
          Reserved in Rent Manager{listing.heldFor ? ` for ${listing.heldFor}` : ''}.{listing.moveIn ? ' The unit needs to be ready by then.' : ' No move-in date is set yet.'}
        </Alert>)}
      {!editing ? (
        <DL items={[
          { label: 'For leasing', value: listing.offer ? 'Listed: the leasing team offers it to renters' : 'Held back' },
          { label: 'Outside brokers', value: listing.offer ? shareWords : 'None while it is held back' },
          listing.offer && listing.share !== 'none' ? { label: 'Specials for brokers', value: listing.specials ? 'They may offer our specials' : 'Asking rent only, no specials' } : null,
        ]} />
      ) : (
        <div className="n-stack tight">
          <Field label="List it for leasing" htmlFor={`${id}-offer`} hint="On: the leasing team offers it to renters once it is vacant.">
            <Switch id={`${id}-offer`} on={offer} onChange={setOffer} label="List it for leasing" />
          </Field>
          <Field label="Outside brokers who see it" htmlFor={`${id}-share`} hint="Brokers see it only while it is listed, vacant and not reserved.">
            <select id={`${id}-share`} className="n-select" value={share} onChange={(e) => setShare(e.target.value as BrokerShare)} disabled={!offer}>
              {(['none', 'all', 'some'] as const).map((s) => <option key={s} value={s}>{SHARE_LABEL[s]}</option>)}
            </select>
          </Field>
          {offer && share === 'some' && (
            <fieldset className="n-checks">
              <legend className="n-label">Brokers</legend>
              {brokers.length ? brokers.map((b) => (
                <label key={b.id} className="n-check">
                  <input type="checkbox" checked={chosen.has(b.id)} onChange={() => toggle(b.id)} />{b.name}{b.firm ? ` (${b.firm})` : ''}
                </label>)) : <p className="n-sub n-m0">No outside brokers yet. They are added on Leasing › Setup.</p>}
            </fieldset>)}
          {offer && share !== 'none' && (
            <label className="n-check"><input type="checkbox" checked={specials} onChange={(e) => setSpecials(e.target.checked)} />Brokers may offer our specials on it</label>)}
          <div className="n-row tight">
            <Button onClick={() => setEditing(false)}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={() => void save()}>Save the listing</Button>
          </div>
        </div>)}
    </section>
  );
}
