import { createClient } from 'npm:@supabase/supabase-js@2';
import { addressOf, isTestName, matchUnit, sameRepair } from '../../../lib/phone-repairs-core.ts';

// Telebroad does not sign its requests, so the unguessable path key is the check.
// POST /phone-routing/<key>/alert           one call result from the Telebroad alert (one per call, sent when it ends)
// GET  /phone-routing/<key>/route?callerid= -> {route: 'repeat' | 'first'}  asked after the manager's queue goes unanswered
// POST /phone-routing/<key>/repair          a repair the receptionist took during a call
// POST /phone-routing/<key>/send            something a resident wants emailed to the address on file
// any  /phone-routing/<key>/now             whether the office is open
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const LOOKBACK_HOURS = 72, KEEP_DAYS = 14;
// Repairs become work orders only when phone_settings.repairs_live is true; until then they are stored as tests.
const AI_LINES = new Set(['0618892', '0618876', '69402']);   // 69402: the closed-hours menu, which passes calls to her
let key: string | null = null;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const norm = (v: unknown) => {
  const d = digits(v);
  return d.length === 10 ? d : d.length === 11 && d[0] === '1' ? d.slice(1) : '';
};
const clean = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};
const iso = (s: unknown) => Number(s) > 1e9 ? new Date(Number(s) * 1000).toISOString() : null;

// Telebroad's numeric status is how many answered. The AI receptionist counts as one,
// so on her lines a person picked up only when it is 2 or more. A call that was picked up and
// then transferred to someone's voicemail comes back as 1, which is right: nobody helped them.
const personAnswered = (kind: string, b: any) => {
  if (!/^answered/i.test(String(b.statusText ?? ''))) return false;
  if (kind === 'outgoing' || !AI_LINES.has(digits(b.calledNumber))) return true;
  return Number(b.status) >= 2;
};

async function decide(caller: string): Promise<[string, string]> {
  if (!caller) return ['first', 'no caller number'];
  const since = new Date(Date.now() - LOOKBACK_HOURS * 3600e3).toISOString();
  const { data, error } = await db.from('phone_events').select('kind,queue_id,answered,started_at')
    .eq('party', caller).gte('started_at', since).order('started_at', { ascending: false }).limit(20);
  if (error) return ['first', 'lookup error'];
  for (const c of data ?? []) {
    if (c.kind === 'outgoing') { if (c.answered) return ['first', 'we called back']; continue; }
    if (c.answered) return ['first', 'last call was answered'];
    if (c.queue_id) return ['repeat', 'unanswered at ' + c.started_at];
  }
  return ['first', 'no unanswered call'];
}

/** The live units at one building number, so the apartment is checked while the caller is still on the line. */
async function checkUnit(street_address: string, unit: string, city: string): Promise<string | null> {
  const a = addressOf(street_address);
  if (!a) return 'the address needs a building number and a street name';
  const { data, error } = await db.from('leasing_units').select('name, street, city, property_id, properties(name)').is('gone_at', null)
    .or(`name.like.${a.building}-%,name.like.${a.building}_-%`).limit(900);
  if (error) { console.error('units', error.message); return null; }
  const m = matchUnit({ street_address, unit, city }, (data ?? []).map((u: any) => ({ ...u, property_name: u.properties?.name ?? null })));
  return m.unit ? null : 'the address and apartment did not match';
}

const SEND: Record<string, string> = { statement: 'account statement', lease: 'copy of the lease', repairs: 'repair update', payment_options: 'list of ways to pay' };
const MATCH = 'The address and apartment did not match. Say "Let me make sure I have the address right", read it back, ask them to spell the street, then try once more. If it still does not match, take a message for the office instead. Never say which apartments exist.';

/** Something a resident wants sent. It only ever goes to the email Rent Manager has for that apartment. */
async function saveSend(b: any) {
  const what = clean(b.what, 20).toLowerCase(), street = clean(b.street_address, 160), unit = clean(b.unit, 40), city = clean(b.city, 60), phone = norm(b.callback_number);
  if (!SEND[what]) return json({ sent: false, tell_caller: 'That cannot be sent. Take a message for the office instead.' });
  if (!street || !unit) return json({ sent: false, tell_caller: 'Ask for the street address and apartment number, then try again.' });
  if (await checkUnit(street, unit, city)) return json({ sent: false, tell_caller: MATCH });
  const { data: setting } = await db.from('phone_settings').select('*').eq('id', true).maybeSingle();
  if (!setting?.sends_to) return json({ sent: false, tell_caller: 'That cannot be sent right now. Take a message for the office instead.' });
  const since = new Date(Date.now() - 12 * 3600e3).toISOString();
  const { data: recent } = await db.from('phone_sends').select('id, street_address, unit').eq('what', what).eq('via', 'email').in('status', ['new', 'sent', 'test']).gte('created_at', since).limit(500);   // a text, or one that failed, is not an email on its way
  const spot = (st: unknown, u: unknown) => JSON.stringify([addressOf(String(st ?? '')), String(u ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')]);
  if ((recent ?? []).some((x: any) => spot(x.street_address, x.unit) === spot(street, unit))) {
    return json({ sent: true, tell_caller: `The ${SEND[what]} was already asked for today and goes to the email on file. Ask them to check spam. If they still don't have it, take a message for the office.` });
  }
  const { error } = await db.from('phone_sends').insert({ what, caller_name: clean(b.caller_name, 120), callback_number: phone, street_address: street, city, unit, ...(isTestName(b.caller_name) ? { status: 'test' } : {}) });
  if (error) { console.error('send', error.message); return json({ sent: false, tell_caller: 'It could not be sent. Take a message for the office instead.' }); }
  console.log('send saved', what);
  return json({ sent: true, tell_caller: `Tell them the ${SEND[what]} is on its way to the email we have on file and should be there in a few minutes, and that if it can't go by email, someone from the office will get back to them. You don't know the email address and can't change it.` });
}

/** Whether the office is open now: Monday to Friday, 9 AM to 5 PM New York, but for the closed days in phone_settings. */
async function officeNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  const { data, error } = await db.from('phone_settings').select('*').eq('id', true).maybeSingle();
  if (error) console.error('settings', error.message);
  const closedDay = ['Sat', 'Sun'].includes(p.weekday) || (data?.holidays ?? []).includes(`${p.year}-${p.month}-${p.day}`);
  const open = !closedDay && Number(p.hour) >= 9 && Number(p.hour) < 17;
  return json({ office: open ? 'OPEN' : 'CLOSED', today: `${p.weekday} ${p.month}/${p.day}/${p.year}`,
    rule: open ? 'People are in the office. Transfers work.' : 'Nobody is in the office. Do not transfer to anyone except the emergency line for a real emergency. Do it yourself or take a message.' });
}

async function saveRepair(b: any) {
  const street = clean(b.street_address, 160), problem = clean(b.problem, 1000), unit = clean(b.unit, 40), city = clean(b.city, 60);
  if (!street || !problem) return json({ saved: false, tell_caller: 'Ask for the street address and what needs fixing, then try again.' });
  const { data: setting } = await db.from('phone_settings').select('*').eq('id', true).maybeSingle();
  const phone = norm(b.callback_number);
  // A test caller stands in for a real tenant: what they report never becomes a real work order, also once it is live.
  const status = setting?.repairs_live === true && !(phone in (setting?.test_callers ?? {})) && !isTestName(b.caller_name) ? 'new' : 'test';
  const row = { caller_name: clean(b.caller_name, 120), callback_number: phone, street_address: street, city, unit, problem,
    location_in_unit: clean(b.location_in_unit, 80), permission_to_enter: clean(b.permission_to_enter, 40) };
  const wrong = await checkUnit(street, unit, city);
  const answer = (n: number) => wrong
    ? { saved: true, request_number: n, address_ok: false, tell_caller: `Saved as request number ${n}, but check the address. Say only "Let me make sure I have the address right", read it back slowly and ask them to spell the street. If they correct anything, send it again with the correction. If it's the same, just tell them it's recorded and the number is ${n}. Don't mention a mismatch, records or who will look at it.` }
    : { saved: true, request_number: n, address_ok: true, tell_caller: `It's recorded. Tell them it's recorded and the request number is ${n}.` };
  // The same call can send twice, or send a corrected address: one row either way.
  const since = new Date(Date.now() - 30 * 60e3).toISOString();
  const { data: recent } = await db.from('phone_maintenance_requests').select('id, street_address, unit, problem, status')
    .eq('callback_number', phone).gte('created_at', since).order('id', { ascending: false }).limit(5);
  const before = phone ? (recent ?? []).find((r: any) => r.problem === problem || sameRepair(problem, r.problem)) : null;
  if (before) {
    if (before.street_address === street && (before.unit ?? '') === unit) return json(answer(before.id));
    if (['new', 'test', 'needs_person'].includes(before.status)) {
      const { data: fixed, error } = await db.from('phone_maintenance_requests').update({ ...row, status, note: null, processed_at: null })
        .eq('id', before.id).eq('status', before.status).select('id');
      if (!error && fixed?.length) { console.log('repair corrected'); return json(answer(before.id)); }
    }
  }
  const { data, error } = await db.from('phone_maintenance_requests').insert({ ...row, status }).select('id').single();
  if (error) { console.error('repair', error.message); return json({ saved: false, tell_caller: "It did not save. Don't say it's recorded. Send the message by email and tell them that." }); }
  console.log('repair saved', status, wrong ? 'unmatched' : 'matched');
  return json(answer(data.id));
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean);
  const action = parts.at(-1), given = parts.at(-2) ?? '';
  if (!key) {
    const { data } = await db.from('phone_hook_config').select('path_key').single();
    key = data?.path_key ?? null;
  }
  if (!key || !same(given, key)) return json({ error: 'not found' }, 404);

  if (action === 'now') return await officeNow();
  if ((action === 'alert' || action === 'repair' || action === 'send') && req.method === 'POST') {
    const text = (await req.text()).slice(0, 60000);
    let b: any; try { b = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    if (action === 'repair') return await saveRepair(b);
    if (action === 'send') return await saveSend(b);
    const kind = b.direction === 'outgoing' ? 'outgoing' : b.direction === 'incoming' ? 'incoming' : null;
    const started = iso(b.startTime);
    if (kind && started && b.callId) {
      const filters = String(b.triggerFilters ?? '');
      const viaQueue = kind === 'incoming' && /type: *group|queue|groups?:/i.test(filters);
      const answered = personAnswered(kind, b);
      console.log('call', kind, 'queue=' + viaQueue, 'status=' + b.status, b.statusText, 'person=' + answered, '| ' + filters.replace(/\d{5,}/g, '#').slice(0, 120));
      const { error } = await db.from('phone_events').insert({
        call_id: String(b.callId), kind,
        party: norm(kind === 'outgoing' ? b.calledNumber : b.callerNumber),
        queue_id: viaQueue ? 'queue' : null,
        outcome: String(b.statusText ?? '').slice(0, 40), answered,
        started_at: started, ended_at: iso(b.endTime),
      });
      if (error) { console.error(error.message); return json({ error: 'not saved' }, 500); }
    }
    if (Math.random() < 0.02) {
      const old = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
      await db.from('phone_events').delete().lt('received_at', old);
      await db.from('phone_route_checks').delete().lt('checked_at', old);
    }
    return json({ ok: true });
  }
  if (action === 'route') {
    const caller = norm(url.searchParams.get('callerid') ?? url.searchParams.get('n'));
    const [route, reason] = await decide(caller);
    console.log('route', caller ? 'has-number' : 'no-number', route, reason);
    await db.from('phone_route_checks').insert({ caller, pm: (url.searchParams.get('pm') ?? '').slice(0, 20), result: route, reason });
    return json({ route });
  }
  return json({ error: 'not found' }, 404);
});

