import { NextResponse, type NextRequest } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mailerConfigured, sendReportMail } from '@/lib/mailer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sends a finished report, with its PDF, to the people allowed to get one.
 *
 * Called by jobs outside the portal, so it has no session: the login middleware
 * lets this path through and the caller must present REPORT_SEND_SECRET as a
 * bearer token instead. Recipients are a fixed list, so a leaked secret can
 * only ever reach Nova's own inboxes.
 *
 * The list is a server setting, REPORT_RECIPIENTS (comma-separated), not written
 * here: the code is public (Dec 2 2026). Only Nova's own addresses count even if
 * the setting names others, and with no setting every recipient is refused.
 *
 * Nothing about the request body or the file is logged.
 */

const allowedRecipients = () => new Set((process.env.REPORT_RECIPIENTS ?? '').split(',')
  .map((s) => s.trim().toLowerCase()).filter((s) => s.endsWith('@novamanage.com')));

const MAX_PDF_BYTES = 5 * 1024 * 1024;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Compares digests, so the lengths always match and the time does not leak either. */
function authorised(header: string | null): boolean {
  const secret = process.env.REPORT_SEND_SECRET;
  if (!secret || !header) return false;
  const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

export async function POST(req: NextRequest) {
  if (!authorised(req.headers.get('authorization'))) return bad('Unauthorised', 401);
  if (!mailerConfigured) return bad('Email is not configured on the portal.', 500);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return bad('Expected multipart form data.');
  }

  const toRaw = form.get('to');
  const subject = form.get('subject');
  const html = form.get('html');
  if (typeof toRaw !== 'string' || typeof subject !== 'string' || typeof html !== 'string') {
    return bad('to, subject and html are required text fields.');
  }
  if (!subject.trim()) return bad('subject is empty.');
  if (!html.trim()) return bad('html is empty.');

  const to = [...new Set(toRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
  if (!to.length) return bad('to has no recipients.');
  const allowed = allowedRecipients();
  const refused = to.filter((r) => !allowed.has(r));
  if (refused.length) return bad(`Recipient not allowed: ${refused.join(', ')}`);

  const files = form.getAll('file');
  if (files.length !== 1) return bad('Exactly one file field named file is required.');
  const file = files[0];
  if (typeof file === 'string') return bad('file must be an uploaded file.');
  if (file.size > MAX_PDF_BYTES) return bad('File is over 5 MB.');
  if (file.size === 0) return bad('File is empty.');

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > MAX_PDF_BYTES) return bad('File is over 5 MB.');
  const looksPdf = bytes.subarray(0, 5).toString('latin1') === '%PDF-';
  const namedPdf = /\.pdf$/i.test(file.name);
  const typedPdf = !file.type || file.type === 'application/pdf' || file.type === 'application/octet-stream';
  if (!looksPdf || !namedPdf || !typedPdf) return bad('File must be a PDF.');

  const sha256 = createHash('sha256').update(bytes).digest('hex');

  try {
    const { messageId } = await sendReportMail(to, subject, html, {
      filename: file.name,
      content: bytes,
      contentType: 'application/pdf',
    });
    return NextResponse.json({ messageId, bytes: bytes.length, sha256 });
  } catch (e) {
    // The SMTP error only — never the message or the attachment.
    console.error('reports/send: SMTP send failed:', e instanceof Error ? e.message : 'unknown error');
    return bad('Sending failed.', 502);
  }
}
