import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * One file from a tenant's history notes in Rent Manager, shown in the browser so a person can
 * look at it before it goes to the attorney (owner, Nov 30 2026: "a preview button to check the
 * document, for a human's second eyes").
 *
 * GET ?case=<case id>&note=<HistoryID>[&file=<FileID>] (a note can carry several files)
 * The file is read fresh from Rent Manager under Nova's login (its links expire), so the check is
 * made here: the case must be one the person can see, and the note must belong to that case's
 * tenant (`rmFileBytes` refuses any other). Nothing is written anywhere.
 */
export async function GET(req: NextRequest) {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  // The tenant's files (the lease, letters) are the case's letters and filings.
  const refused = await refusal(sb, 'collections.cases', 'view') ?? await refusal(sb, 'collections.cases.filings', 'view');
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });

  const caseId = req.nextUrl.searchParams.get('case') ?? '';
  const note = Number(req.nextUrl.searchParams.get('note'));
  const fileParam = req.nextUrl.searchParams.get('file');
  const fileId = fileParam == null ? null : Number(fileParam);
  if (fileId != null && (!Number.isInteger(fileId) || fileId <= 0)) return NextResponse.json({ error: 'Which file?' }, { status: 400 });
  if (!/^[0-9a-f-]{36}$/.test(caseId) || !Number.isInteger(note) || note <= 0) return NextResponse.json({ error: 'Which file?' }, { status: 400 });

  // Read through the case view: a case the person may not see is simply not found.
  const { data: c } = await sb.from('collections_cases_seen').select('id, location_id, tenant_id').eq('id', caseId).maybeSingle();
  if (!c) return NextResponse.json({ error: 'No such case.' }, { status: 404 });

  const { rmFileBytes } = await import('@/lib/collections-emails');
  let file: Awaited<ReturnType<typeof rmFileBytes>> = null;
  try { file = await rmFileBytes(c, note, fileId); } catch { file = null; }
  if (!file) return NextResponse.json({ error: 'That file could not be read from Rent Manager.' }, { status: 404 });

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
