/**
 * Leasing: where every building is (owner, Dec 10 2026: "Make sure the portal knows where every building,
 * property and unit is: street address, city, neighbourhood and latitude/longitude ... so a reply can offer
 * the prospect other offered units: near the one they asked about, across the city, or in another city").
 *
 * Rent Manager gives each property and each unit an address with its city, state and ZIP. A unit's street
 * carries its apartment ("15 Example Street Unit 1 EL"); the building is the street without it, so the units
 * of one building share one place. Each place is located once by the US Census geocoder (lib/leasing-places.ts)
 * and its neighbourhood is the team's, typed on Units. Pure, so it is tested (scripts/test-leasing-places.mts).
 */
import { normStreet } from '@/lib/leasing-units-core';

/**
 * The building's street from a unit's street: the apartment part taken off ("Unit 1 EL", "Apt 3B", "#4",
 * "Suite 2", "3rd Floor", "Fl 2", "Basement"). A street with no apartment part is itself.
 */
export function buildingStreet(street: string | null | undefined): string | null {
  let s = String(street ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  // ", Unit 3" / " Unit 3" / " Apt. 3B" / " Apartment 2" / " Suite 2" / " Ste 2" / " Rm 4" and anything after it.
  s = s.replace(/[,\s]+(?:unit|apt\.?|apartment|suite|ste\.?|room|rm\.?|bldg\.?|building)\b.*$/i, '');
  // " #4", " # 4B"
  s = s.replace(/[,\s]+#\s*\S.*$/, '');
  // " 3rd Floor", " Floor 2", " Fl 2", " FL2", " Basement", " Bsmt", " Garden Level"
  s = s.replace(/[,\s]+(?:\d+(?:st|nd|rd|th)\s+(?:fl\.?|floor)|(?:fl\.?|floor)\s*\d+|basement|bsmt|garden level|attic)\b.*$/i, '');
  s = s.replace(/[,\s]+$/, '').trim();
  return s || null;
}

/** ZIP's first five digits, or null. */
export function zip5(z: string | null | undefined): string | null {
  const m = String(z ?? '').match(/\d{5}/);
  return m ? m[0] : null;
}

/**
 * One key per address in a location: the street compared the way units are placed (case, punctuation and
 * Street/St don't matter), the city and the ZIP. Locations are separate Rent Manager databases, so the
 * location is part of the key: the same street in two locations is two places, never one.
 */
export function placeKey(location: number, street: string, city: string | null | undefined, zip: string | null | undefined): string {
  return `${location}|${normStreet(street)}|${String(city ?? '').toLowerCase().replace(/[^a-z ]+/g, '').trim()}|${zip5(zip) ?? ''}`;
}

export type RmAddress = { Street?: string | null; City?: string | null; State?: string | null; PostalCode?: string | null; IsPrimary?: boolean; IsBilling?: boolean };

/** A property's own address from Rent Manager's list: its primary address that isn't the billing one (the office's). */
export function propertyAddress(list: RmAddress[] | null | undefined): { street: string; city: string | null; state: string | null; zip: string | null } | null {
  const usable = (list ?? []).filter((a) => a && String(a.Street ?? '').trim() && !a.IsBilling);
  const a = usable.find((x) => x.IsPrimary) ?? usable[0];
  if (!a) return null;
  const t = (v: unknown) => (String(v ?? '').trim() || null);
  return { street: String(a.Street).replace(/\s+/g, ' ').trim(), city: t(a.City), state: t(a.State), zip: t(a.PostalCode) };
}

/** The one-line address the geocoder is asked for. */
export function oneLine(p: { street: string; city: string | null; state: string | null; zip: string | null }): string {
  return [p.street, p.city, [p.state, zip5(p.zip)].filter(Boolean).join(' ')].filter((x) => x && String(x).trim()).join(', ');
}

/** The US Census geocoder's address search: free, no key, US addresses only. Only the building's address is sent. */
export function censusUrl(address: string): string {
  const q = new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' });
  return `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${q}`;
}

/** The Census answer's first match, or null when it found none. x is the longitude, y the latitude. */
export function readCensus(json: any): { lat: number; lng: number; matched: string | null } | null {
  const m = json?.result?.addressMatches?.[0];
  const x = Number(m?.coordinates?.x), y = Number(m?.coordinates?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(y) > 90 || Math.abs(x) > 180) return null;
  return { lat: Math.round(y * 1e6) / 1e6, lng: Math.round(x * 1e6) / 1e6, matched: m?.matchedAddress ? String(m.matchedAddress) : null };
}

/** Miles between two points, as the crow flies (haversine). */
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A map link for a place: its position when known, else its address. */
export function mapLink(p: { lat: number | null; lng: number | null; street: string; city: string | null; state: string | null; zip: string | null }): string {
  const q = p.lat !== null && p.lng !== null ? `${p.lat},${p.lng}` : oneLine(p);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/** A position typed by hand: "41.76, -72.67". Null when it isn't one. */
export function readLatLng(text: string): { lat: number; lng: number } | null {
  const m = String(text ?? '').trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
}

/** Whether a place is due to be located: not placed by hand, no position yet, and fewer than three tries. */
export function locateDue(p: { lat: number | null; located_by: string | null; locate_tries: number }): boolean {
  return p.lat === null && p.located_by !== 'person' && (p.locate_tries ?? 0) < 3;
}
