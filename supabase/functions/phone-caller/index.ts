import { createClient } from 'npm:@supabase/supabase-js@2';
import { ASK_AGAIN, accountFor, answerFor, historyFor, numberMissing, numberOnLine, spokenDay, tenDigits, TEXT_KINDS, type AccountRow } from '../../../lib/phone-account-core.ts';
import { apartmentsFor } from '../../../lib/phone-apartments-core.ts';

// Who is on the line, what they may hear about their own account, and what is texted or emailed to them.
// Telebroad does not sign its requests, so the unguessable path key is the check.
// GET  /phone-caller/<key>/start?n=   asked by Telebroad's call flow as a call comes in -> {route: 'ai' | 'alarm'}
// POST /phone-caller/<key>/account    {caller_number}
// POST /phone-caller/<key>/history    {caller_number, month: "2026-11" or nothing}
// POST /phone-caller/<key>/apartments {bedrooms, town, max_rent}
// POST /phone-caller/<key>/send       {what, via, caller_number, caller_name, street_address, unit, city}
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
let key: string | null = null;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const clean = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000, DAY = 86_400_000;
const FIELDS = 'location_id, tenant_id, phones, text_phones, data, read_at';

function officeOpen(holidays: string[]): boolean {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const h = Number(p.hour);
  return !['Sat', 'Sun'].includes(p.weekday) && h >= 9 && h < 17 && !holidays.includes(`${p.year}-${p.month}-${p.day}`);
}

async function start(n: string) {
  const { data: s } = await db.from('phone_settings').select('alarm_numbers, holidays').eq('id', true).maybeSingle();
  if (n) {
    const { error } = await db.from('phone_live_calls').insert({ number: n });
    if (error) console.error('start', error.message);
    if (Math.random() < 0.05) {
      await db.from('phone_live_calls').delete().lt('started_at', ago(2 * DAY));
      await db.from('phone_lookups').delete().lt('at', ago(90 * DAY));
    }
  }
  // By day a person at Nova takes the alarm company's call; she connects them.
  const alarm = !!n && !officeOpen(s?.holidays ?? []) && (s?.alarm_numbers ?? []).map(tenDigits).includes(n);
  console.log('start', n ? 'has-number' : 'no-number', alarm ? 'alarm' : 'ai');
  return json({ route: alarm ? 'alarm' : 'ai' });
}

/** The number really on this call, and the accounts it may open. */
async function caller(said: unknown): Promise<{ n: string; rows: AccountRow[] }> {
  const want = tenDigits(said);
  if (!want) return { n: '', rows: [] };
  const [live, ended, set] = await Promise.all([
    db.from('phone_live_calls').select('number, started_at').eq('number', want).gte('started_at', ago(30 * MIN)),
    db.from('phone_events').select('party, ended_at').eq('party', want).gte('started_at', ago(60 * MIN)),
    db.from('phone_settings').select('accounts_live, test_callers').eq('id', true).maybeSingle(),
  ]);
  const wrong = live.error ?? ended.error ?? set.error;
  if (wrong) { console.error('caller', wrong.message); return { n: '', rows: [] }; }
  const n = numberOnLine(want, live.data ?? [], (ended.data ?? []).map((e: any) => ({ number: e.party, ended_at: e.ended_at })));
  if (!n) return { n: '', rows: [] };
  const stand = (set.data?.test_callers ?? {})[n];
  if (stand) {
    const [loc, tenant] = String(stand).split(':').map(Number);
    const { data } = await db.from('phone_accounts').select(FIELDS).eq('location_id', loc).eq('tenant_id', tenant);
    return { n, rows: (data ?? []).map((r: any) => ({ ...r, phones: [n], text_phones: [n] })) };
  }
  if (!set.data?.accounts_live) return { n, rows: [] };
  const { data, error } = await db.from('phone_accounts').select(FIELDS).contains('phones', [n]).limit(3);
  if (error) console.error('accounts', error.message);
  return { n, rows: data ?? [] };
}

/** What this phone already went through with us, so nobody has to start over. */
async function before(n: string): Promise<Record<string, string>> {
  if (!n) return {};
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), day = (x: string) => spokenDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(x)), today);
  const [calls, asked] = await Promise.all([
    db.from('phone_events').select('kind, answered, started_at').eq('party', n).gte('started_at', ago(3 * DAY)).order('started_at', { ascending: false }).limit(12),
    db.from('phone_maintenance_requests').select('id, problem, status, created_at').eq('callback_number', n).gte('created_at', ago(14 * DAY)).order('id', { ascending: false }).limit(3),
  ]);
  const out: Record<string, string> = {}, missed: string[] = [];
  for (const c of calls.data ?? []) { if (c.answered) break; if (c.kind === 'incoming') missed.push(c.started_at); }
  // `answered` is about a person: a call the receptionist took herself counts here too, so it never says nobody picked up.
  if (missed.length > 1) out.called_before = `On their last ${missed.length} calls since ${day(missed.at(-1)!)} they didn’t reach a person. If they say they keep calling, believe them and say you’re sorry, once. If they want a person, don’t ask them why.`;
  const real = (asked.data ?? []).filter((r: any) => r.status !== 'test');
  if (real.length) out.repairs_taken_by_phone = real.map((r: any) => `Request ${r.id} on ${day(r.created_at)}: ${String(r.problem).slice(0, 140)}`).join(' | ');
  return out;
}

async function history(b: any) {
  if (numberMissing(b.caller_number)) return json({ tell: ASK_AGAIN });
  const { n, rows } = await caller(b.caller_number);
  console.log('history', rows.length ? 'known' : 'unknown');
  return json(historyFor(n, rows, b.month));
}

async function apartments(b: any) {
  const { data, error } = await db.from('phone_apartments').select('apartments, facts, read_at').eq('id', true).maybeSingle();
  if (error || !data || Date.now() - Date.parse(data.read_at) > 6 * 60 * MIN) return json({ found: false, tell: 'The open apartments can\u2019t be seen right now. Take their name, number, how many bedrooms, where and by when, and send it to Leasing.' });
  return json(apartmentsFor({ near: clean(b.near, 200), bedrooms: clean(b.bedrooms, 30), town: clean(b.town, 60), max_rent: clean(b.max_rent, 20) }, data.apartments, data.facts));
}

async function account(b: any) {
  if (numberMissing(b.caller_number)) { console.log('account blank'); return json({ tell: ASK_AGAIN }); }
  const { n, rows } = await caller(b.caller_number);
  const a = accountFor(n, rows);
  const { error } = await db.from('phone_lookups').insert({ number: n, result: a.known ? 'known' : a.why, ...(a.known ? { location_id: a.row.location_id, tenant_id: a.row.tenant_id } : {}) });
  // An account is opened only when the opening can be logged.
  if (error) { console.error('lookup', error.message); return json(answerFor('', [])); }
  console.log('account', a.known ? 'known' : a.why);
  return json({ ...answerFor(n, rows), ...await before(n) });
}

const WORDS: Record<string, string> = { statement: 'balance and statement', lease: 'copy of the lease', repairs: 'repair update', payment_options: 'ways to pay', app_setup: 'app setup details', cashpay: 'CashPay steps', office: 'office address and hours', apartments: 'list of open apartments', apply: 'application link' };
const no = (tell_caller: string) => json({ sent: false, tell_caller });

async function send(b: any, routing: string) {
  const what = clean(b.what, 20).toLowerCase(), via = clean(b.via, 10).toLowerCase() === 'text' ? 'text' : 'email';
  if (!WORDS[what]) return no('That can’t be sent. Take a message for the office instead.');
  if (numberMissing(b.caller_number)) return no(ASK_AGAIN);
  const { n, rows } = await caller(b.caller_number);
  const a = accountFor(n, rows), row = a.known ? a.row : null;
  const looking = what === 'apartments' ? { details: { near: clean(b.near, 200), bedrooms: clean(b.bedrooms, 30), town: clean(b.town, 60), max_rent: clean(b.max_rent, 20) } } : {};
  const base = { what, via, ...looking, caller_name: clean(b.caller_name, 120), callback_number: n || tenDigits(b.callback_number) };
  const save = async (x: Record<string, unknown>, done: string) => {
    let q = db.from('phone_sends').select('id').eq('what', String(x.what ?? what)).eq('via', via).gte('created_at', ago(5 * MIN)).in('status', ['new', 'sent', 'test']).limit(1);
    q = row ? q.eq('location_id', row.location_id).eq('tenant_id', row.tenant_id) : q.eq('to_phone', n);
    const { data: had } = await q;
    if (had?.length) return json({ sent: true, tell_caller: `It was already sent a moment ago. ${done}` });
    const { error } = await db.from('phone_sends').insert({ ...base, ...x });
    if (error) { console.error('send', error.message); return no('It could not be sent. Take a message for the office instead.'); }
    console.log('send saved', via, what, row ? 'known' : 'unknown');
    return json({ sent: true, tell_caller: done });
  };
  if (via === 'text') {
    if (!(what in TEXT_KINDS)) return no('A lease can’t be texted. Offer to email it to the address on file instead.');
    if (!n) return no('This phone can’t be texted from this call. If they want it in writing, offer the email on file, with their address and apartment.');
    if (row && !row.text_phones.includes(n)) return no('This number has texts turned off. Offer the email on file instead.');
    if (!row && !TEXT_KINDS[what as keyof typeof TEXT_KINDS]) return no('That is about an account, and this number isn’t on one. Offer the email on file instead, with their address and apartment. Don’t tell them why.');
    if (row?.data.in_collections && what === 'statement') return no('Their property manager has to go over the balance with them. Offer to connect them or take a message. Don’t say why.');
    return await save({ to_phone: n, ...(row ? { location_id: row.location_id, tenant_id: row.tenant_id, street_address: row.data.street, unit: row.data.unit } : {}) },
      `Tell them the ${WORDS[what]} will be texted to the phone they’re calling from, in a couple of minutes.`);
  }
  if (what === 'office') return no('Just tell them: 36 Forest Street, Hartford, Monday to Friday, 9 AM to 5 PM. Or text it.');
  if (what === 'apply') return no('The application link goes by text. Offer to text it.');
  const kind = what === 'app_setup' || what === 'cashpay' ? 'payment_options' : what;
  if (row) {
    if (!row.data.has_email) return no('There is no email on file. Offer to text it, or take a message for their manager.');
    if (row.data.in_collections && kind === 'statement') return no('Their property manager has to go over the balance with them. Offer to connect them or take a message. Don’t say why.');
    return await save({ what: kind, location_id: row.location_id, tenant_id: row.tenant_id, street_address: row.data.street, unit: row.data.unit },
      `Tell them the ${WORDS[what]} is on its way to the email we have on file, in a few minutes. You don’t know the address and can’t change it.`);
  }
  // Not known by their number: the address and apartment decide, as before.
  if (kind === 'apartments') return no('Without a phone number on file it can only be texted. Offer to text it to the phone they’re calling from.');
  const r = await fetch(routing, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, what: kind }) });
  return json(await r.json().catch(() => ({ sent: false, tell_caller: 'It could not be sent. Take a message for the office instead.' })));
}

Deno.serve(async (req) => {
  const url = new URL(req.url), parts = url.pathname.split('/').filter(Boolean), action = parts.at(-1), given = parts.at(-2) ?? '';
  if (!key) { const { data } = await db.from('phone_hook_config').select('path_key').single(); key = data?.path_key ?? null; }
  if (!key || !same(given, key)) return json({ error: 'not found' }, 404);
  if (action === 'start') return await start(tenDigits(url.searchParams.get('n')));
  if (req.method === 'POST' && ['account', 'history', 'apartments', 'send'].includes(action ?? '')) {
    let b: any; try { b = JSON.parse((await req.text()).slice(0, 20000)); } catch { return json({ error: 'bad json' }, 400); }
    try { return action === 'account' ? await account(b) : action === 'history' ? await history(b) : action === 'apartments' ? await apartments(b) : await send(b, `${Deno.env.get('SUPABASE_URL')}/functions/v1/phone-routing/${key}/send`); }
    catch (e) { console.error(action, String((e as Error)?.message ?? e)); return action === 'account' || action === 'history' ? json(answerFor('', [])) : no('It could not be sent. Take a message for the office instead.'); }
  }
  return json({ error: 'not found' }, 404);
});
