import { NextResponse, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { saveText } from '@/lib/leasing-contacts';
import { smsOf } from '@/lib/leasing-contacts-core';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Telebroad's webhooks (owner, Dec 7 2026: "Go ahead with Webhook"). Telebroad posts each text sent or
 * received on the account (the AccountSMS event) here as it happens; a text with a lead's number goes on
 * the lead's timeline (lib/leasing-contacts.ts saveText). Other events are answered and left alone: calls
 * are read every five minutes from Telebroad's call records.
 *
 * Telebroad signs nothing, so the address itself is the secret: it carries ?key=<TELEBROAD_WEBHOOK_SECRET>,
 * set in Vercel and in the subscription. A wrong or missing key is refused. Telebroad doesn't retry and
 * waits at most 30 seconds, so the answer is quick; a text it posts twice is kept once (its id).
 */
export async function POST(req: NextRequest) {
  const secret = process.env.TELEBROAD_WEBHOOK_SECRET ?? '';
  const given = req.nextUrl.searchParams.get('key') ?? req.headers.get('x-webhook-key') ?? '';
  const ok = secret.length >= 24 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Not JSON' }, { status: 400 }); }
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });

  const events: any[] = Array.isArray(body) ? body : Array.isArray(body?.events) ? body.events : [body];
  const done = { texts: 0, skipped: 0 };
  for (const e of events.slice(0, 50)) {
    const type = String(e?.webhookType ?? e?.type ?? e?.event ?? '');
    const sms = /sms/i.test(type) || (!type && e?.message !== undefined) ? smsOf(e) : null;
    if (!sms) { done.skipped++; continue; }
    if ((await saveText(db, sms)) === 'text') done.texts++;
  }
  return NextResponse.json({ ok: true, ...done });
}
