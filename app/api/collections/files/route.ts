import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { fileRefused } from '@/lib/download-refused';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * One file from a tenant's history notes in Rent Manager, shown in the browser so a person can
 * look at it before it goes to the attorney (owner, Nov 30 2026: "a preview button to check the
 * document, for a human's second eyes").
 *
 * GET ?case=<case id>&note=<HistoryID>[&file=<FileID>] (a note can carry several files); a negative
 * note is a signing packet (minus its id) and needs the file: a lease signed in Rent Manager is kept there.
 * The file is read fresh from Rent Manager under Nova's login (its links expire), so the check is
 * made here: the case must be one the person can see, and the note must belong to that case's
 * tenant (`rmFileBytes` refuses any other). Nothing is written anywhere.
 */
export async function GET(req: NextRequest) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fileRefused(req, '/login', 401, 'Sign in to open the file.');
  // The tenant's files (the lease, letters) are the case's letters and filings.
  const refused = await refusal(sb, 'collections.cases', 'view') ?? await refusal(sb, 'collections.cases.filings', 'view');
  const caseId = req.nextUrl.searchParams.get('case') ?? '';
  // A refused file sends the person back to its case, which shows why (never raw JSON in a tab).
  const back = /^[0-9a-f-]{36}$/.test(caseId) ? `/collections/cases/${caseId}` : '/collections/cases';
  if (refused) return fileRefused(req, back, 403, refused);

  const note = Number(req.nextUrl.searchParams.get('note'));
  const fileParam = req.nextUrl.searchParams.get('file');
  const fileId = fileParam == null ? null : Number(fileParam);
  if (fileId != null && (!Number.isInteger(fileId) || fileId <= 0)) return fileRefused(req, back, 400, 'That link names no file. Open the file again from the case.');
  if (!/^[0-9a-f-]{36}$/.test(caseId) || !Number.isInteger(note) || note === 0 || (note < 0 && fileId == null)) return fileRefused(req, back, 400, 'That link names no file. Open the file again from the case.');

  // Read through the case view: a case the person may not see is simply not found.
  const { data: c } = await sb.from('collections_cases_seen').select('id, location_id, tenant_id').eq('id', caseId).maybeSingle();
  if (!c) return fileRefused(req, '/collections/cases', 404, 'That case was not found, or it is not one you can see.');

  const { rmFileBytes } = await import('@/lib/collections-emails');
  let file: Awaited<ReturnType<typeof rmFileBytes>> = null;
  try { file = await rmFileBytes(c, note, fileId); } catch { file = null; }
  if (!file) return fileRefused(req, back, 404, 'That file could not be read from Rent Manager. Try again in a minute.');

  const b = file.content;
  // Shown in the browser when it can be (PDF, pictures); anything else downloads.
  const type = file.contentType === 'application/pdf' ? 'application/pdf'
    : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : file.contentType;
  const inline = /^(application\/pdf|image\/)/.test(type);
  const name = file.filename.replace(/["\\\r\n]/g, '');
  return new NextResponse(Buffer.from(b), { headers: {
    'Content-Type': type,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}
