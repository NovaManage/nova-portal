import { NextResponse, type NextRequest } from 'next/server';
import { PDFDocument } from 'pdf-lib';
import { supabaseServer } from '@/lib/supabase/server';
import { withRm } from '@/lib/rm-client';
import { refusal } from '@/lib/permissions/server';
import { event } from '@/lib/collections-run';
import { printedPatch, todayNY, fmtDay } from '@/lib/collections';
import { fileRefused } from '@/lib/download-refused';

/**
 * Where a refused letter sends the person back to: the Collections page they opened it from (only its
 * path, on this portal), else Letters. The page shows the reason (owner, Dec 8 2026: never raw JSON in a tab).
 */
const backTo = (req: NextRequest) => {
  try {
    const from = new URL(req.headers.get('referer') ?? '');
    if (from.host === req.nextUrl.host && from.pathname.startsWith('/collections')) return from.pathname;
  } catch { /* no referer */ }
  return '/collections/letters';
};

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * The NTQ letters the portal made, and any letter Rent Manager printed into a
 * tenant's history, put together into one PDF to print or download.
 *
 * GET ?kind=ntq|reinstatement&ids=<case id>,<case id>[&download=1]
 * Each file's link is read fresh from RM (its links expire). Nothing is
 * written to RM; the case remembers when its letter was last printed here, and an NTQ printed
 * (opened to print, not downloaded) is recorded as signed and sent to the marshal that day —
 * one step at Nova (owner, Nov 2026) — for someone who may edit cases.
 */
export async function GET(req: NextRequest) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fileRefused(req, '/login', 401, 'Sign in to open the letters.');
  // The letters come from Rent Manager under Nova's login, so the check is made here.
  // The letters state what the tenant owes: Balances and ledger too (security review H2).
  const refused = await refusal(sb, 'collections.cases', 'view') ?? await refusal(sb, 'collections.cases.balances', 'view');
  if (refused) return fileRefused(req, backTo(req), 403, refused);

  const kind = req.nextUrl.searchParams.get('kind') === 'reinstatement' ? 'reinstatement' : 'ntq';
  const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200);
  if (!ids.length) return fileRefused(req, backTo(req), 400, 'No letters were chosen. Pick the cases, then open their letters.');

  // Read through the view that hides balances and Tenant identity without their part (security review H2).
  const { data: cases } = await sb.from('collections_cases_seen')
    .select('id, name, location_id, tenant_id, property_short, unit, letters, status, issued_on, signed_on, sent_marshal_on, served_on, sent_attorney_on, intake, is_test, test_days')
    .in('id', ids);
  const list = (cases ?? []).filter((c: any) => c.letters?.[kind]?.note_id || c.letters?.[kind]?.path)
    .sort((a: any, b: any) => `${a.property_short ?? ''} ${a.unit ?? ''}`.localeCompare(`${b.property_short ?? ''} ${b.unit ?? ''}`, undefined, { numeric: true }));
  if (!list.length) return fileRefused(req, backTo(req), 404, 'None of these has the letter in Rent Manager yet. Make the letters first.');

  const out = await PDFDocument.create();
  const missed: string[] = [];
  await withRm(async (rm) => {
    for (const c of list) {
      try {
        const add = async (buf: ArrayBuffer) => {
          const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
          for (const p of await out.copyPages(doc, doc.getPageIndices())) out.addPage(p);
        };
        // Made by the portal: kept in its own storage.
        if (c.letters[kind].path) {
          const dl = await sb.storage.from('collections-docs').download(c.letters[kind].path);
          if (dl.error || !dl.data) throw new Error('no file');
          await add(await dl.data.arrayBuffer());
          continue;
        }
        const r = await rm.request('GET', `HistoryNotes/${c.letters[kind].note_id}`, { locationId: c.location_id, query: { embeds: 'Attachment' } });
        const n = Array.isArray(r.data) ? r.data[0] : r.data;
        const url = n?.Attachment?.DownloadURL;
        if (!url || Number(n?.ParentID) !== Number(c.tenant_id)) throw new Error('no file');
        const f = await fetch(url, { cache: 'no-store' });
        if (!f.ok) throw new Error(`HTTP ${f.status}`);
        const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
        for (const p of await out.copyPages(doc, doc.getPageIndices())) out.addPage(p);
      } catch { missed.push(c.name); }
    }
  }, { patient: true });
  if (!out.getPageCount()) return fileRefused(req, backTo(req), 502, `The letters could not be read from Rent Manager (${missed.join(', ')}). Try again in a minute.`);

  const at = new Date().toISOString();
  const download = Boolean(req.nextUrl.searchParams.get('download'));
  // Recording writes the case, which Cases › Case details and history owns: Edit there, as the database asks.
  const canRecord = kind === 'ntq' && !download && !(await refusal(sb, 'collections.cases.details', 'edit'));
  for (const c of list.filter((x: any) => !missed.includes(x.name))) {
    const day = c.is_test && c.test_days ? new Date(Date.parse(`${todayNY()}T12:00:00Z`) + c.test_days * 86400000).toISOString().slice(0, 10) : todayNY();
    const p = canRecord ? printedPatch(c, day) : null;
    await sb.from('collections_cases').update({ letters: { ...c.letters, [kind]: { ...c.letters[kind], printed_at: at } }, ...(p ?? {}) }).eq('id', c.id);
    if (p) await event(sb, { case_id: c.id, by: user.id, kind: 'marshal', text: `NTQ printed — signed and sent to the marshal ${fmtDay(p.sent_marshal_on)}`,
      undo: { signed_on: c.signed_on ?? null, sent_marshal_on: c.sent_marshal_on ?? null } });
  }
  // New York's day, not the server's (after 7 PM the UTC date is already tomorrow).
  const name = `${kind === 'ntq' ? 'NTQ letters' : 'Reinstatement letters'} ${todayNY()}.pdf`;
  const bytes = await out.save();
  return new NextResponse(Buffer.from(bytes), { headers: {
    'Content-Type': 'application/pdf', 'Cache-Control': 'no-store',
    'Content-Disposition': `${req.nextUrl.searchParams.get('download') ? 'attachment' : 'inline'}; filename="${name}"`,
    ...(missed.length ? { 'X-Letters-Missed': encodeURIComponent(missed.join(', ')) } : {}),
  } });
}
