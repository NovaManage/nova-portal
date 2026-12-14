import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { signedIn } from '@/lib/compliance-data';
import {
  loadCase, loadCases, loadDoc, loadInbox, loadIssuers, loadOpenForMatch, loadPeople, loadProperties, loadUnits, loadVioSettings,
} from '@/lib/compliance-violations-data';
import { followUpOf, matchUnit, normRef, type Kind, type LetterDoc } from '@/lib/compliance-violations-core';
import { todayNY } from '@/lib/dates';
import FileView from './FileView';

export const dynamic = 'force-dynamic';

const plain = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Check one letter and file it. /letters/<file>?n=<letter in the file> fills the form from what was read;
 * /letters/new is a case entered by hand. The unit, the authority and the case it follows are found here
 * from the reading and offered, never filed without the person: ?case=<id> picks the case to add it to.
 */
export default async function FileLetter({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ n?: string; case?: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'compliance.violations.cases', 'edit')) notFound();
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const isNew = id === 'new';
  if (!isNew && !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const doc = isNew ? null : await loadDoc(sb, id);
  if (!isNew && !doc) notFound();
  const n = Number(q.n);
  const index = doc && Number.isInteger(n) && n >= 0 && n < doc.documents.length ? n : null;
  const x: LetterDoc | null = index != null ? doc!.documents[index] : null;
  const today = todayNY();
  const [me, units, properties, issuers, people, open, settings, openRows, inbox] = await Promise.all([
    signedIn(sb), loadUnits(sb), loadProperties(sb), loadIssuers(sb), loadPeople(sb), loadOpenForMatch(sb), loadVioSettings(sb),
    loadCases(sb, today, { open: true }), loadInbox(sb),
  ]);
  // The letters still waiting after this one, oldest first: filing or setting this one aside opens the next,
  // so a letter read is never left unfiled (owner, Dec 14 2026).
  const waiting = inbox.filter((d) => d.status === 'read').sort((a, b) => a.created_at.localeCompare(b.created_at))
    .flatMap((d) => d.documents.map((y, i) => ({ id: d.id, i, done: !!(y.filed_case_id || y.set_aside) })))
    .filter((w) => !w.done && !(w.id === doc?.id && w.i === index));
  const next = waiting.length ? { href: `/compliance/violations/letters/${waiting[0].id}?n=${waiting[0].i}`, left: waiting.length } : null;

  // The authority by its name as the letter gives it (one per name and kind).
  const kind: Kind = x?.kind ?? 'city';
  const issuer = x?.issuer_name ? issuers.find((i) => i.kind === kind && (plain(i.name) === plain(x.issuer_name)
    || plain(i.name).includes(plain(x.issuer_name)) || plain(x.issuer_name).includes(plain(i.name)))) ?? null : null;
  const unit = x ? matchUnit(x.address, x.unit, units) : null;
  const follow = x ? followUpOf({ kind, ref_no: x.ref_no, issuer_id: issuer?.id ?? null, rm_unit_id: unit?.unit?.rm_unit_id ?? null,
    rm_location_id: unit?.unit?.rm_location_id ?? null, original_inspection_date: x.original_inspection_date }, open) : { match: null, offer: [] };
  const wanted = typeof q.case === 'string' && /^[0-9a-f-]{36}$/i.test(q.case) ? q.case : null;
  const target = wanted ?? (q.case === 'none' ? null : follow.match?.id ?? null);
  const into = target ? await loadCase(sb, target, today) : null;

  return (
    <FileView doc={doc ? { id: doc.id, file_name: doc.file_name, pages: doc.pages } : null} index={index} x={x} today={today} me={me ?? null}
      units={units} properties={properties} issuers={issuers} people={people} settings={settings}
      issuerId={issuer?.id ?? null} unitMatch={unit} offered={follow.offer.map((c) => c.id)}
      openCases={openRows.map((c) => ({ id: c.id, kind: c.kind, label: `${c.place}${c.ref_no ? ` (${c.ref_no})` : ''}`, title: c.title,
        sameRef: !!x?.ref_no && normRef(c.ref_no) === normRef(x.ref_no) }))}
      into={into} chose={wanted != null || q.case === 'none'} next={next} />
  );
}
