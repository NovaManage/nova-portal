/**
 * Leasing: emails, texts, voicemails, agents' free times and a lead's next step
 * (lib/leasing-contacts-core.ts), on invented people and numbers. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tallyTodos,
  addressesIn, cleanEmail, inboxOther, cleanSender, senderKey, senderIgnored, isWebsiteForm, whereFrom, parseWebsiteMessage, looksLikeRenter, textShown, cleanHours, emailGist, formatEmail, leadTodo, freeRanges, freeSlots, hoursLabel, hoursSummary, leadForEmail, nextStep, ownWords, parseVoicemailEmail, smsOf, weekdayOf, zillowChat,
} from '../lib/leasing-contacts-core.ts';
import { englishOf, looksSpanish } from '../lib/leasing-english.ts';
import { hashOf } from '../lib/translate.ts';
import { checkEmail, checkText, headerWord, mimeMessage } from '../lib/leasing-mail.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

/* Zillow chat (owner, Dec 16 2026) */
check('a Zillow conversation: theirs and ours in order, notes and stages left out, our emails without quotes', () => {
  const chat = zillowChat([
    { id: 'c', at: '2026-12-14T15:00:00Z', kind: 'email', body: 'Saturday at 11 works.\n\nOn Mon, Dec 14, 2026 at 9:12 AM Renter <x> wrote:\n> Can I see it?', detail: { direction: 'out' }, by_name: 'Agent One' },
    { id: 'a', at: '2026-12-14T14:12:00Z', kind: 'zillow', body: 'Is the 2 bedroom still available?' },
    { id: 'n', at: '2026-12-14T14:30:00Z', kind: 'note', body: 'Called, no answer' },
    { id: 'b', at: '2026-12-14T14:20:00Z', kind: 'zillow_reply', body: 'Hola', english: 'Hello' },
    { id: 'd', at: '2026-12-14T16:00:00Z', kind: 'email', body: 'Thanks!', detail: { direction: 'in' } },
    { id: 'e', at: '2026-12-14T16:10:00Z', kind: 'zillow_reply', body: '   ' },
  ]);
  assert.deepEqual(chat.map((m) => [m.id, m.mine]), [['a', false], ['b', false], ['c', true], ['d', false]]);
  assert.equal(chat[1].text, 'Hello', 'Spanish reads in English');
  assert.equal(chat[2].text, 'Saturday at 11 works.', 'the quoted message is left off');
  assert.equal(chat[2].by, 'Agent One');
});

/* emails */
check('every address in a header, lower case, once', () => {
  assert.deepEqual(addressesIn('Renter One <Renter.One@Example.com>, leasing@nova.example.com, renter.one@example.com'), ['renter.one@example.com', 'leasing@nova.example.com']);
});
check('what they wrote, without the quoted earlier messages', () => {
  assert.equal(ownWords('Is Saturday ok?\n\nThanks\n\nOn Mon, Dec 7, 2026 at 10:02 AM Leasing <leasing@nova.example.com> wrote:\n> Hi, when can you come?'), 'Is Saturday ok?\n\nThanks');
  assert.equal(ownWords('Yes please\nOn Mon, Dec 7, 2026 at 10:02 AM Leasing\n<leasing@nova.example.com> wrote:\n> earlier'), 'Yes please');
  assert.equal(ownWords('Sounds good\n-----Original Message-----\nFrom: x'), 'Sounds good');
  assert.equal(ownWords('> only quoted'), '> only quoted');   // never empty when the email has text
});
check('the whole email without its signature, phone footer, notices or stray links', () => {
  const mail = 'Hi Sam,\n\nIs the 2 bedroom on Elm still open? I can come Saturday after 11.\n[image: logo]\n<https://track.example.com/x>\n\nThanks,\nPat Renter\nSenior Analyst | Example Co\n(555) 201-0147\nwww.example.com\n\nOn Mon, Dec 7, 2026 at 10:02 AM Leasing <leasing@nova.example.com> wrote:\n> Hi Pat';
  assert.equal(cleanEmail(mail), 'Hi Sam,\n\nIs the 2 bedroom on Elm still open? I can come Saturday after 11.');
  assert.equal(cleanEmail('Yes, Saturday works.\n\nSent from my iPhone'), 'Yes, Saturday works.');
  assert.equal(cleanEmail('See you then.\n--\nPat\n555-201-0147'), 'See you then.');
  assert.equal(cleanEmail('Attached is my ID.\nCONFIDENTIALITY NOTICE: This email is for the named person only.'), 'Attached is my ID.');
  // A "thanks" in the middle of a long email is not its end.
  const long = 'Thanks for the tour.\nA\nB\nC\nD\nE\nF\nG\nH\nI\nJ';
  assert.equal(cleanEmail(long), long);
  assert.equal(cleanEmail('Thanks,\nPat'), 'Thanks,\nPat');   // never empty when the email has text
});
check('an email’s gist: its first sentences, without the greeting', () => {
  assert.equal(emailGist('Hi Sam,\n\nIs the 2 bedroom on Elm still open? I can come Saturday after 11.\n\nThanks,\nPat'), 'Is the 2 bedroom on Elm still open? I can come Saturday after 11.');
  const g = emailGist('Hello,\n' + 'We would like to apply for the unit and have a few questions about parking, pets and the deposit. '.repeat(3));
  assert.ok(g.length <= 161 && g.endsWith('.'), g);
});
const leads = [
  { id: 'a', email: 'renter.one@example.com', received_at: '2026-11-10T15:00:00Z' },
  { id: 'b', email: 'renter.one@example.com', received_at: '2026-12-01T15:00:00Z' },
  { id: 'c', email: 'renter.two@example.com', received_at: '2026-11-20T15:00:00Z' },
];
check('an email from a lead is theirs, coming in; to the latest lead that came in before it', () => {
  const r = leadForEmail(leads, { from: 'Renter One <renter.one@example.com>', to: 'leasing@nova.example.com', at: '2026-12-03T10:00:00Z' }, 'nova.example.com');
  assert.deepEqual([r?.lead.id, r?.direction], ['b', 'in']);
  const earlier = leadForEmail(leads, { from: 'renter.one@example.com', to: 'leasing@nova.example.com', at: '2026-11-15T10:00:00Z' }, 'nova.example.com');
  assert.equal(earlier?.lead.id, 'a');
});
check('an email the team sent is the recipient’s, going out', () => {
  const r = leadForEmail(leads, { from: 'Leasing <leasing@nova.example.com>', to: 'Renter Two <renter.two@example.com>, agent@nova.example.com', at: '2026-11-21T10:00:00Z' }, 'nova.example.com');
  assert.deepEqual([r?.lead.id, r?.direction], ['c', 'out']);
});
check('an email with no lead’s address is no lead’s', () => {
  assert.equal(leadForEmail(leads, { from: 'vendor@supplies.example.com', to: 'leasing@nova.example.com', at: '2026-11-21T10:00:00Z' }, 'nova.example.com'), null);
});

/* voicemails */
const VM_TEXT = ' New voicemail from 15552010147 in mailbox 102.\n\n| |\n| Hi, You have received a new voicemail. |\n\n| From | 15552010147 () |\n| Date & Time | 12/07/2026 2:05:09 PM |\n| Duration | 01:12 |\n| Mailbox | 102 |\n| Transcript | hi this is a renter calling about the two bedroom is it still available please call me back |\n\n| [ Delete this voicemail ](https://service.example/x) |';
check('Telebroad’s voicemail email: the caller, when (New York), how long, and the transcript', () => {
  const v = parseVoicemailEmail({ from: 'Voicemail Notification <voicemail@telebroad.example.com>', subject: 'New voicemail from  15552010147 in mailbox 102.', text: VM_TEXT });
  assert.deepEqual(v, { phone: '5552010147', at: '2026-12-07T19:05:00.000Z', seconds: 72,
    transcript: 'hi this is a renter calling about the two bedroom is it still available please call me back', mailbox: '102' });
});
check('a caller with a place name in the subject is still found by number', () => {
  const v = parseVoicemailEmail({ from: 'voicemail@telebroad.example.com', subject: 'New voicemail from SPRINGFIELD 15552010199 in mailbox 7.', text: 'no table' });
  assert.deepEqual([v?.phone, v?.mailbox, v?.transcript, v?.at], ['5552010199', '7', null, null]);
});
check('another email is no voicemail', () => {
  assert.equal(parseVoicemailEmail({ from: 'someone@example.com', subject: 'New voicemail from 15552010147', text: '' }), null);
  assert.equal(parseVoicemailEmail({ from: 'voicemail@telebroad.example.com', subject: 'Your invoice', text: '' }), null);
});

/* texts */
check('a text from Telebroad’s webhook: received is incoming from the renter, to the line', () => {
  assert.deepEqual(smsOf({ id: 991, direction: 'received', startTime: '2026-12-07T19:05:00Z', fromNumber: '15552010147', toNumber: '15550100000', message: 'Is it available?', media: [], webhookType: 'AccountSMS' }),
    { id: '991', at: '2026-12-07T19:05:00.000Z', direction: 'incoming', outside: '5552010147', line: '5550100000', text: 'Is it available?', media: 0 });
});
check('sent is outgoing to the renter; epoch seconds are read as a time', () => {
  const s = smsOf({ id: 'x2', direction: 'sent', startTime: 1796670300, fromNumber: '5550100000', toNumber: '(555) 201-0147', message: 'Yes, come Saturday' });
  assert.deepEqual([s?.direction, s?.outside, s?.line, s?.at], ['outgoing', '5552010147', '5550100000', '2026-12-07T19:05:00.000Z']);
});
check('a payload without an id, a direction or a real number is no text', () => {
  assert.equal(smsOf({ direction: 'received', fromNumber: '5552010147' }), null);
  assert.equal(smsOf({ id: 1, direction: 'sideways', fromNumber: '5552010147', startTime: '2026-12-07T19:05:00Z' }), null);
  assert.equal(smsOf({ id: 1, direction: 'received', fromNumber: '12345', startTime: '2026-12-07T19:05:00Z' }), null);
  assert.equal(smsOf(null), null);
});
check('a text from a conversation: Telebroad’s other names, the conversation’s numbers, and an id made when it has none', () => {
  const ctx = { line: '5550100000', other: '5552010147' };
  assert.deepEqual(smsOf({ idx: 5, direction: 'in', time: 1796670300, msgdata: 'Still open?' }, ctx),
    { id: '5', at: new Date(1796670300 * 1000).toISOString(), direction: 'incoming', outside: '5552010147', line: '5550100000', text: 'Still open?', media: 0 });
  const out = smsOf({ sender: '15550100000', receiver: '5552010147', created_at: '2026-12-07T19:05:00Z', body: 'Yes' }, ctx);
  assert.equal(out?.direction, 'outgoing');
  assert.equal(out?.outside, '5552010147');
  const again = smsOf({ sender: '15550100000', receiver: '5552010147', created_at: '2026-12-07T19:05:00Z', body: 'Yes' }, ctx);
  assert.equal(out?.id, again?.id);
  assert.ok(out?.id.startsWith('h'));
});

/* hours and free times */
check('hours keep only real days with a start before the end', () => {
  assert.deepEqual(cleanHours({ mon: [['10:00', '17:00']], tue: [['17:00', '10:00']], wed: [['9', '5']], sun: null, xyz: [['10:00', '11:00']] }), { mon: [['10:00', '17:00']] });
  assert.deepEqual(cleanHours('nonsense'), {});
});
check('hours kept the old way, one range a day, read as one range', () => {
  assert.deepEqual(cleanHours({ mon: ['10:00', '17:00'], tue: ['17:00', '10:00'] }), { mon: [['10:00', '17:00']] });
});
check('a day can have several ranges: kept in order, overlapping ones joined, bad ones dropped', () => {
  assert.deepEqual(cleanHours({ mon: [['14:00', '17:00'], ['10:00', '12:00']] }), { mon: [['10:00', '12:00'], ['14:00', '17:00']] });
  assert.deepEqual(cleanHours({ tue: [['10:00', '13:00'], ['12:00', '15:00'], ['16:00', '15:00']] }), { tue: [['10:00', '15:00']] });
});
check('a weekday from a New York date, and hours in words', () => {
  assert.deepEqual([weekdayOf('2026-12-07'), weekdayOf('2026-12-13')], ['mon', 'sun']);
  assert.deepEqual([hoursLabel([['10:00', '17:30']]), hoursLabel([['09:00', '12:00'], ['14:00', '17:00']]), hoursLabel(undefined), hoursLabel([])],
    ['10am to 5:30pm', '9am to 12pm, 2pm to 5pm', 'Off', 'Off']);
});
check('hours in a line: the same hours together, a run of days as a range', () => {
  const nine: [string, string][] = [['10:00', '17:00']];
  assert.equal(hoursSummary({ mon: nine, tue: nine, wed: nine, thu: nine, fri: nine, sat: [['10:00', '14:00']] }), 'Mon to Fri 10am to 5pm; Sat 10am to 2pm');
  assert.equal(hoursSummary({ mon: nine, wed: nine }), 'Mon, Wed 10am to 5pm');
  assert.equal(hoursSummary({ mon: [['10:00', '12:00'], ['14:00', '17:00']], tue: nine }), 'Mon 10am to 12pm, 2pm to 5pm; Tue 10am to 5pm');
  assert.equal(hoursSummary({}), 'No hours set');
});
check('free times: the hours in half hours, long enough, not over a taken time', () => {
  const hours = { mon: [['10:00', '12:00']] as [string, string][] };
  // 11:00–11:30 New York is taken (16:00–16:30 UTC in December).
  const s = freeSlots(hours, '2026-12-07', [{ start: '2026-12-07T16:00:00Z', end: '2026-12-07T16:30:00Z' }], { minutes: 30 });
  assert.deepEqual(s.map((x) => x.start), ['2026-12-07T15:00:00.000Z', '2026-12-07T15:30:00.000Z', '2026-12-07T16:30:00.000Z']);
});
check('free times in two ranges never run over the gap between them', () => {
  // 10 to 11 and 1 to 2: an hour-long showing fits at 10:00 and 1:00 only, never 10:30 across lunch.
  const s = freeSlots({ mon: [['10:00', '11:00'], ['13:00', '14:00']] }, '2026-12-07', [], { minutes: 60 });
  assert.deepEqual(s.map((x) => x.start), ['2026-12-07T15:00:00.000Z', '2026-12-07T18:00:00.000Z']);
});
check('no free time on a day off, or before now', () => {
  assert.deepEqual(freeSlots({ mon: [['10:00', '12:00']] }, '2026-12-08', [], { minutes: 30 }), []);
  const s = freeSlots({ mon: [['10:00', '12:00']] }, '2026-12-07', [], { minutes: 30, now: new Date('2026-12-07T16:10:00Z') });
  assert.deepEqual(s.map((x) => x.start), ['2026-12-07T16:30:00.000Z']);
});
check('free times run together into ranges', () => {
  const s = freeSlots({ mon: [['10:00', '13:00']] }, '2026-12-07', [{ start: '2026-12-07T16:00:00Z', end: '2026-12-07T16:30:00Z' }], { minutes: 30 });
  assert.deepEqual(freeRanges(s).map((r) => [r.start, r.end]), [['2026-12-07T15:00:00.000Z', '2026-12-07T16:00:00.000Z'], ['2026-12-07T16:30:00.000Z', '2026-12-07T18:00:00.000Z']]);
});
check('summer time: 10am in July is 14:00 UTC', () => {
  assert.equal(freeSlots({ wed: ['10:00', '11:00'] }, '2027-07-07', [], { minutes: 60 })[0].start, '2027-07-07T14:00:00.000Z');
});

/* next step */
const now = new Date('2026-12-07T18:00:00Z');
const L = (x: any) => ({ stage: 'new', waiting_since: null, phone: '5552010147', conversation_url: null, ...x });
check('a new lead: answer them, by phone where there is one', () => {
  const n = nextStep(L({}), [], now);
  assert.deepEqual([n.key, n.line.includes('call or text')], ['answer', true]);
});
check('a contacted lead: book a showing; one waiting on us: answer first', () => {
  assert.equal(nextStep(L({ stage: 'contacted' }), [], now).key, 'book');
  assert.equal(nextStep(L({ stage: 'contacted', waiting_since: '2026-12-07T15:00:00Z' }), [], now).key, 'reply');
});
check('a showing gone past still booked: did they come; one to come: showing booked', () => {
  assert.equal(nextStep(L({ stage: 'booked' }), [{ status: 'booked', starts_at: '2026-12-07T15:00:00Z' }], now).key, 'result');
  const n = nextStep(L({ stage: 'booked' }), [{ status: 'booked', starts_at: '2026-12-08T15:00:00Z' }], now);
  assert.deepEqual([n.key, n.title], ['result', 'Showing booked']);
  assert.equal(nextStep(L({ stage: 'booked' }), [], now).key, 'book');
});
check('showed: the application; applied: Rent Manager; moved and lost: nothing', () => {
  assert.equal(nextStep(L({ stage: 'showed' }), [{ status: 'showed', starts_at: '2026-12-05T15:00:00Z' }], now).key, 'apply');
  assert.equal(nextStep(L({ stage: 'applied' }), [], now).key, 'wait_rm');
  assert.equal(nextStep(L({ stage: 'moved' }), [], now).key, 'done');
  assert.equal(nextStep(L({ stage: 'lost' }), [], now).key, 'lost');
});

/* an email laid out to read */
check('an HTML email as text: stars become a heading, split points a list, wrapped lines one paragraph', () => {
  const mail = 'Hello Pat,\n*Apartment Availability List for 1 bedroom *\n\n*Elm Court*\n\n   -\n\n   554-A2 — $1,150\n   -\n\n   554-A5 — Price not listed\n\nThank you for your inquiry regarding our available apartments. We\nappreciate your interest and are happy to help.\n\n--\n[image: photo]\n*An Agent*\n*Leasing Coordinator*';
  assert.deepEqual(formatEmail(mail), [
    { kind: 'p', text: 'Hello Pat,' },
    { kind: 'h', text: 'Apartment Availability List for 1 bedroom' },
    { kind: 'h', text: 'Elm Court' },
    { kind: 'list', items: ['554-A2 — $1,150', '554-A5 — Price not listed'] },
    { kind: 'p', text: 'Thank you for your inquiry regarding our available apartments. We appreciate your interest and are happy to help.' },
  ]);
});
check('short lines stay one to a line; "- " points are a list; bold inside a sentence loses its stars', () => {
  assert.deepEqual(formatEmail('11 Elm St — C9 — $1,150\n99 Oak St — 204 — $1,150\n\n- Bring ID\n- Bring a pay stub\n\nThe *deposit* is due Friday.'), [
    { kind: 'p', text: '11 Elm St — C9 — $1,150\n99 Oak St — 204 — $1,150' },
    { kind: 'list', items: ['Bring ID', 'Bring a pay stub'] },
    { kind: 'p', text: 'The deposit is due Friday.' },
  ]);
});

/* what is outstanding on a lead */
{
  const T = { targetMin: 15, followDays: 3 };
  const at = new Date('2026-12-07T17:00:00Z');
  const lead = (x: any) => ({ stage: 'contacted', received_at: '2026-12-01T15:00:00Z', waiting_since: null, last_activity_at: '2026-12-06T15:00:00Z', ...x });
  check('a booked showing gone past is overdue before anything else', () => {
    const t = leadTodo(lead({ stage: 'new' }), [{ status: 'booked', starts_at: '2026-12-05T15:00:00Z', ends_at: '2026-12-05T15:30:00Z' }], at, T)!;
    assert.deepEqual([t.key, t.due, t.late], ['result', true, true]);
    assert.match(t.label, /Sat, Dec 5/);
  });
  check('a showing gone past stops being outstanding once the lead is past it (applied, owner Dec 8 2026)', () => {
    const past = [{ status: 'booked', starts_at: '2026-12-05T15:00:00Z', ends_at: '2026-12-05T15:30:00Z' }];
    assert.equal(leadTodo(lead({ stage: 'applied' }), past, at, T)!.key, 'wait');
    assert.equal(leadTodo(lead({ stage: 'showed' }), past, at, T)!.key, 'apply');
    assert.equal(leadTodo(lead({ stage: 'booked' }), past, at, T)!.key, 'result');
  });
    check('new: answer them, late past the target; wrote again: answer that', () => {
    assert.deepEqual(leadTodo(lead({ stage: 'new', received_at: '2026-12-07T16:50:00Z' }), [], at, T), { key: 'answer', label: 'Answer them\u00a0· waiting 10 min', due: true, late: false });
    assert.equal(leadTodo(lead({ stage: 'new', received_at: '2026-12-07T14:00:00Z' }), [], at, T)!.late, true);
    assert.equal(leadTodo(lead({ waiting_since: '2026-12-07T16:00:00Z' }), [], at, T)!.key, 'reply');
  });
  check('a showing to come: not due, says when; booked with none on the calendar: book it', () => {
    const t = leadTodo(lead({ stage: 'booked' }), [{ status: 'booked', starts_at: '2026-12-08T20:00:00Z' }], at, T)!;
    assert.deepEqual([t.key, t.due, t.label], ['upcoming', false, 'Showing Tue, Dec 8, 3:00 PM']);
    assert.deepEqual([leadTodo(lead({ stage: 'booked' }), [], at, T)!.key, leadTodo(lead({ stage: 'booked' }), [], at, T)!.due], ['book', true]);
  });
  check('contacted or showed: due only once quiet for the follow-up days', () => {
    assert.equal(leadTodo(lead({}), [], at, T)!.due, false);
    assert.deepEqual([leadTodo(lead({ last_activity_at: '2026-12-02T15:00:00Z' }), [], at, T)!.key, leadTodo(lead({ last_activity_at: '2026-12-02T15:00:00Z' }), [], at, T)!.due], ['follow', true]);
    assert.equal(leadTodo(lead({ stage: 'showed', last_activity_at: '2026-12-02T15:00:00Z' }), [], at, T)!.key, 'apply');
    assert.equal(leadTodo(lead({ stage: 'applied' }), [], at, T)!.due, false);
    assert.equal(leadTodo(lead({ stage: 'lost' }), [], at, T), null);
  });
}

check('a text written like an email shows without its signature', () => {
  const sent = 'Thank you for your inquiry.\n\nHow many bedrooms are you looking for?\n\nKind regards,\n\n\n\n--\nphoto\nSam Agent\nLeasing Coordinator\n555.201.0147';
  assert.deepEqual(textShown(sent), { text: 'Thank you for your inquiry.\n\nHow many bedrooms are you looking for?\n\nKind regards,', signed: true });
  assert.deepEqual(textShown('See you at 3 -- thanks'), { text: 'See you at 3 -- thanks', signed: false });
  assert.deepEqual(textShown(null), { text: '', signed: false });
});

/* Spanish read in English (lib/leasing-english.ts) */
check('renters’ everyday Spanish goes to the translator; plain English doesn’t', () => {
  for (const es of ['Gracias', 'Ok esta bien', 'Hola buenas tardes, quiero ver el apartamento mañana', 'Soy Pat, voy de camino', 'Ya le envie el contrato', 'Tiene disponible un cuarto?'])
    assert.ok(looksSpanish(es), es);
  for (const en of ['Is the 2 bedroom on Elm still open?', 'Yes, Saturday works.', 'See you at 3', 'ok', '', null])
    assert.ok(!looksSpanish(en as any), String(en));
});
check('the kept English shows only for the words it was made from, and only when it says something else', () => {
  const es = 'Ok esta bien';
  assert.equal(englishOf(es, { of: hashOf(es), text: 'Ok, that’s fine', lang: 'es' }), 'Ok, that’s fine');
  assert.equal(englishOf('Ok esta bien, gracias', { of: hashOf(es), text: 'Ok, that’s fine', lang: 'es' }), null);   // changed since
  assert.equal(englishOf(es, { lang: 'en' }), null);                                                              // looked at: English
  assert.equal(englishOf('Gracias', { of: hashOf('Gracias'), text: 'gracias', lang: 'es' }), null);              // says the same
  assert.equal(englishOf(es, null), null);
});

/* writing to a lead from the portal (lib/leasing-mail.ts) */
check('an email is plain RFC 2822 that reads back whole, accents and all', () => {
  const raw = mimeMessage({ from: 'leasing@example.invalid', to: 'renter@example.invalid', subject: 'Your tour — Tuesday',
    text: 'Hi,\nSee you at 10.\nGracias, José', messageId: 'abc@example.invalid', date: new Date('2026-12-08T15:00:00Z') });
  const mail = Buffer.from(raw, 'base64url').toString('utf8');
  const [head, body] = mail.split('\r\n\r\n');
  assert.match(head, /^From: leasing@example.invalid\r\nTo: renter@example.invalid\r\n/);
  assert.match(head, /Subject: =\?UTF-8\?B\?/);
  assert.match(head, /Message-ID: <abc@example.invalid>/);
  assert.match(head, /Date: Tue, 08 Dec 2026 15:00:00 \+0000/);
  assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'), 'Hi,\r\nSee you at 10.\r\nGracias, José');
});
check('a plain subject stays as written; a line break can’t start a new header', () => {
  assert.equal(headerWord('Your tour'), 'Your tour');
  assert.equal(headerWord('Hi\r\nBcc: x@example.invalid'), 'Hi Bcc: x@example.invalid');
});
check('an email needs a subject and words; a text needs words and stays short', () => {
  assert.deepEqual(checkEmail({ subject: ' Tour ', text: ' Hi ' }), { ok: true, subject: 'Tour', text: 'Hi' });
  assert.equal(checkEmail({ subject: '', text: 'Hi' }).ok, false);
  assert.equal(checkEmail({ subject: 'Tour', text: '  ' }).ok, false);
  assert.deepEqual(checkText(' On my way '), { ok: true, text: 'On my way' });
  assert.equal(checkText('').ok, false);
  assert.equal(checkText('x'.repeat(1001)).ok, false);
});

check('an email in the leasing inbox not from Zillow: a renter is listed, Nova, a lead and automated mail are not (owner, Dec 9 2026)', () => {
  const o = { ownDomain: 'example.org', leadEmails: new Set(['known@example.com']) };
  assert.equal(inboxOther({ from: 'Rita Renter <rita@example.net>', headers: {} }, o), 'review');
  assert.equal(inboxOther({ from: 'A Teammate <team@example.org>', headers: {} }, o), 'own');
  assert.equal(inboxOther({ from: 'Known <Known@Example.com>', headers: {} }, o), 'lead');
  assert.equal(inboxOther({ from: 'News <news@example.net>', headers: { 'list-unsubscribe': '<mailto:x@example.net>' } }, o), 'automated');
  assert.equal(inboxOther({ from: 'no-reply@example.net', headers: {} }, o), 'automated');
  assert.equal(inboxOther({ from: 'Bulk <bulk@example.net>', headers: { precedence: 'bulk' } }, o), 'automated');
});

// An invented box on a free mail service, written in parts as the seed writes its addresses.
const free = (box: string) => `${box}${'@'}gmail.com`;
check('senders that are never renters: kept as a domain or an address; a free mail service by address only (owner, Dec 10 2026)', () => {
  assert.equal(cleanSender(' @Agents.Example.net '), 'agents.example.net');
  assert.equal(cleanSender('Someone@Example.org'), 'someone@example.org');
  assert.equal(cleanSender('not a sender'), null);
  assert.equal(cleanSender(''), null);
  assert.equal(senderKey('An Agent <ann@agents.example.net>'), 'agents.example.net');
  assert.equal(senderKey(`A Tenant <${free('not-a-real-tenant-0001')}>`), free('not-a-real-tenant-0001'));
  assert.equal(senderKey('nobody'), null);
  // A person on the website form is left out alone, never their whole domain (owner, Dec 10 2026).
  assert.equal(senderKey('Rita Renter <rita@agents.example.net>', { person: true }), 'rita@agents.example.net');
  assert.ok(isWebsiteForm('New message from Rita Renter'));
  assert.ok(!isWebsiteForm('Re: your listing'));
  // Each row says where it came from, not "Not from Zillow".
  assert.equal(whereFrom({ reason: 'other', subject: 'New message from Rita Renter', from_addr: 'Rita <rita@example.net>' }), 'Website form');
  assert.equal(whereFrom({ reason: 'unreadable', subject: 'x', from_addr: `Zillow <a${'@'}convo.zillow.com>` }), 'Zillow, not read');
  assert.equal(whereFrom({ reason: 'other', subject: 'Lead', from_addr: `Apartments <leads${'@'}apartments.com>` }), 'Apartments.com email');
  assert.equal(whereFrom({ reason: 'other', subject: 'Hi', from_addr: 'Ann <ann@example.org>' }), 'Email');
  const list = ['agents.example.net', free('not-a-real-tenant-0001')];
  assert.equal(senderIgnored('ann@agents.example.net', list), true);
  assert.equal(senderIgnored('bo@mail.agents.example.net', list), true, 'a subdomain is covered');
  assert.equal(senderIgnored('bo@otheragents.example.net', list), false, 'a different domain ending the same is not');
  assert.equal(senderIgnored(free('NOT-A-REAL-TENANT-0001'), list), true);
  assert.equal(senderIgnored(free('not-a-real-tenant-0002'), list), false, 'an address on the list hides only that address');
  assert.equal(senderIgnored(null, list), false);
});

check('a website contact-form email: the renter’s name, email and message are read from it (owner, Dec 10 2026)', () => {
  const w = parseWebsiteMessage({ subject: 'New message from Rita Renter', text: 'I would like to schedule a view looking for 1 bedroom apartment. -Rita Renter ( rita@example.net )' });
  assert.deepEqual(w, { name: 'Rita Renter', email: 'rita@example.net', message: 'I would like to schedule a view looking for 1 bedroom apartment.' });
  const hyphen = parseWebsiteMessage({ subject: 'New message from Ana', text: 'Need a 2-bedroom, move-in Jan 1\n-Ana Lee-Ortiz ( Ana@Example.org )' });
  assert.equal(hyphen?.email, 'ana@example.org');
  assert.equal(hyphen?.name, 'Ana Lee-Ortiz');
  assert.equal(hyphen?.message, 'Need a 2-bedroom, move-in Jan 1');
  assert.equal(parseWebsiteMessage({ subject: 'Re: your application', text: 'x -A ( a@example.net )' }), null, 'not the form’s subject');
  assert.equal(parseWebsiteMessage({ subject: 'New message from Bo', text: 'No address here' }), null, 'no address to answer');
});

check('a website message becomes a lead only when it reads like someone looking for a home', () => {
  assert.equal(looksLikeRenter('I would like to schedule a view looking for 1 bedroom apartment'), true);
  assert.equal(looksLikeRenter('Hola estoy buscando studio, ustedes tienen alguno disponibles?'), true);
  assert.equal(looksLikeRenter('Do you have a 2br available in January?'), true);
  assert.equal(looksLikeRenter('My family office is looking for one apartment building to partner with this year'), false, 'a pitch');
  assert.equal(looksLikeRenter('Do you still do tenant placement? We are interested in backing property management companies'), false);
  assert.equal(looksLikeRenter('Up to a $750K line of credit for vacancies and repairs'), false);
  assert.equal(looksLikeRenter('The heat is not working in my living room. Please send someone to fix.'), false, 'a tenant’s repair');
  assert.equal(looksLikeRenter('hago entrega del apartamento'), false, 'a tenant moving out');
  assert.equal(looksLikeRenter('We make a travel catalogue and want to add your business'), false);
  assert.equal(looksLikeRenter(''), false);
});


check('what is waiting is counted one way: Today, the menu and Home all read leasingWaiting (sweep, Dec 15 2026)', () => {
  const now = new Date('2027-01-05T15:00:00Z');
  const ago = (min: number) => new Date(+now - min * 60_000).toISOString();
  const lead = (id: string, stage: any, o: any = {}) => ({ id, stage, received_at: o.received ?? ago(30), waiting_since: o.waiting ?? null, last_activity_at: o.active ?? ago(10) });
  const open = [
    lead('a', 'new', { received: ago(30) }),           // to answer, not late
    lead('b', 'new', { received: ago(200) }),          // to answer, late
    lead('c', 'contacted', { waiting: ago(90) }),      // wrote again, late (home used to count this as well as a "new")
    lead('d', 'booked'),                               // a showing gone past
    lead('e', 'contacted', { active: ago(5 * 1440) }), // follow up
    lead('f', 'contacted'),                            // nothing due yet
  ];
  const showings = [{ lead_id: 'd', status: 'booked', starts_at: ago(120), ends_at: ago(90) }];
  const t = tallyTodos(open, showings, now, { targetMin: 60, followDays: 2 });
  assert.equal(t.waiting, 5);
  assert.equal(t.late, 3);
  assert.deepEqual(t.byKind.get('answer'), { n: 2, late: 1 });
  assert.deepEqual(t.byKind.get('reply'), { n: 1, late: 1 });
  assert.deepEqual(t.byKind.get('result'), { n: 1, late: 1 });
  assert.deepEqual(t.byKind.get('follow'), { n: 1, late: 0 });
  // Each place that shows the count reads the one loader, and none counts leads by itself.
  for (const f of ['app/leasing/page.tsx', 'lib/home-queue.ts', 'lib/module-status.ts']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.match(src, /leasingWaiting\(/, `${f} counts with leasingWaiting`);
    assert.doesNotMatch(src, /from\('leasing_leads'\)/, `${f} does not read leads by itself`);
  }
  for (const f of ['app/inventory/page.tsx', 'lib/home-queue.ts', 'lib/module-status.ts'])
    assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /inventoryNeeds\(/, `${f} counts Inventory with inventoryNeeds`);
});

check('an agent’s email to a Zillow relay address lands on that Zillow lead, as ours (owner, Dec 16 2026)', () => {
  // The reader gives a relay-only lead its relay as its address (lib/leasing-contacts.ts allLeads).
  const relay = ['abc123', 'convo.zillow.com'].join('@');
  const leads = [{ id: 'z', email: relay, received_at: '2026-12-10T10:00:00Z' }];
  const r = leadForEmail(leads, { from: 'Agent <agent@nova.example.com>', to: `Renter via Zillow <${relay}>`, at: '2026-12-11T10:00:00Z' }, 'nova.example.com');
  assert.deepEqual([r?.lead.id, r?.direction], ['z', 'out']);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll leasing contact checks passed.');
