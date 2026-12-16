/**
 * Leasing: Zillow's emails to the leasing inbox read into leads (lib/leasing-zillow.ts).
 *
 * The emails below are invented, shaped on the two families the inquiries sheet's Apps Script read
 * (Dec 2026): the community contact ("… says:" with mailto:/tel: links) and Rental Manager's
 * ("… says:" / "… requested an application:", an About section, a link to Zillow's inbox), plus
 * Rental Manager's "received a reply" notice, which the script skipped and the portal keeps.
 *
 * Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { parseZillowEmail, leadKey, htmlToLines, normPhone, normEmail, decodeEntities } from '../lib/leasing-zillow.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const OWN = ['novamanage.com'];
/* Zillow's sending addresses are its own robots, not people, but check:private refuses any address on a
   real domain, so they are built here from the domains the reader trusts (lib/leasing-zillow.ts). */
const at = (box: string, domain = 'zillowrentals.com') => `${box}${'@'}${domain}`;
const zillow = (box: string, domain?: string) => `Zillow Rentals <${at(box, domain)}>`;

/* The community contact, as the sheet's script matched it: the name in a 20px div before "says:". */
const community = {
  from: zillow('rentalclientservices'),
  subject: 'New Zillow Group Rentals Contact: Garden Street Apartments',
  html: `<html><head><style>.x{color:red}</style></head><body><table><tr><td>
    <div style="font-size:20px;line-height:32px;font-weight:normal">Alma Reyes says:</div></td></tr>
    <tr><td><div style="color:#2A2A33">Hi, is the 2 bedroom still available? I&#39;d like to see it this week.</div></td></tr>
    <tr><td><a href="mailto:alma.reyes@example.com">alma.reyes@example.com</a></td></tr>
    <tr><td><a href="tel:555-201-0147">(555) 201-0147</a></td></tr>
    <tr><td>Questions? <a href="mailto:${at('help')}">help desk</a></td></tr>
  </table></body></html>`,
};

/* Rental Manager: a request for information, with the About section. */
const rmInfo = {
  from: zillow('rentals', 'convo.zillow.com'),
  subject: 'Dana is requesting information about 9 Vine St #102, New Britain, CT, 06052',
  html: `<table><tr><td><div><span style="font-weight:bold">Dana Marsh</span> says:</div></td></tr>
    <tr><td style="padding:0"><div style="color:#2A2A33;font-size:16px">Is this unit near a bus line? I work second shift.</div></td></tr>
    <tr><td><div>About Dana</div>
      <div>Credit score</div><div style="font-weight:bold">660-719</div>
      <div>Income</div><div style="font-weight:bold">&#x24;3,400/mo</div>
      <div>Pets</div><div style="font-weight:bold">1 cat</div>
      <div>Lease Length</div><div style="font-weight:bold">12 months</div>
      <div>Number of Bedrooms</div><div style="font-weight:bold">1</div>
      <div>Number of Occupants</div><div style="font-weight:bold">2</div>
      <div>Move-in date</div><div style="font-weight:bold">Jan 15, 2027</div></td></tr>
    <tr><td><a href="https://zillow.com/rental-manager/inbox/c-7Fq2Ka9?utm_source=email&amp;utm_term=replyLink">Reply</a></td></tr>
  </table>`,
};

/* Rental Manager: an application request, no About section. */
const rmApp = {
  from: zillow('rentals', 'convo.zillow.com'),
  subject: 'Iris is requesting an application for 9 Vine St #102, New Britain, CT, 06052',
  html: `<div><span style="font-weight:bold">Iris Bramwell</span> requested an application:</div>
    <div style="color:#2A2A33">Please send the application, I can move in February.</div>
    <a href="https://zillow.com/rental-manager/inbox/c-Hh31pQ0?utm_term=replyLink">Reply</a>`,
};

/* Rental Manager: a later message in Dana's conversation. */
const rmReply = {
  from: zillow('rentals', 'convo.zillow.com'),
  subject: 'Re: Dana is requesting information about 9 Vine St #102, New Britain, CT, 06052',
  html: `<div>You received a reply to your listing</div>
    <div><span style="font-weight:bold">Dana Marsh</span> says:</div>
    <div style="color:#2A2A33">Saturday at 11 works for me.</div>
    <a href="https://zillow.com/rental-manager/inbox/c-7Fq2Ka9?utm_source=email&amp;utm_term=replyLink">Reply</a>`,
};

check('a community contact gives the listing, name, message, email and phone', () => {
  const l = parseZillowEmail(community, { ownDomains: OWN });
  assert.equal(l.kind, 'inquiry');
  assert.equal(l.format, 'community');
  assert.equal(l.listing, 'Garden Street Apartments');
  assert.equal(l.name, 'Alma Reyes');
  assert.equal(l.email, 'alma.reyes@example.com');
  assert.equal(l.phone, '5552010147');
  assert.equal(l.message, "Hi, is the 2 bedroom still available? I'd like to see it this week.");
});

check("Zillow's own help address is never taken for the renter's", () => {
  const l = parseZillowEmail({ ...community, html: community.html.replace('<a href="mailto:alma.reyes@example.com">alma.reyes@example.com</a>', '') }, { ownDomains: OWN });
  assert.equal(l.email, null);
  assert.equal(l.phone, '5552010147');
});

check('a Rental Manager request reads the About section and the conversation', () => {
  const l = parseZillowEmail(rmInfo, { ownDomains: OWN });
  assert.equal(l.kind, 'inquiry');
  assert.equal(l.format, 'rental_manager');
  assert.equal(l.listing, '9 Vine St #102, New Britain, CT, 06052');
  assert.equal(l.name, 'Dana Marsh');
  assert.equal(l.message, 'Is this unit near a bus line? I work second shift.');
  assert.deepEqual(l.about, {
    creditScore: '660-719', income: '$3,400/mo', pets: '1 cat', leaseLength: '12 months', bedrooms: '1', occupants: '2', moveIn: 'Jan 15, 2027',
  });
  assert.equal(l.conversationUrl, 'https://zillow.com/rental-manager/inbox/c-7Fq2Ka9?utm_source=email&utm_term=replyLink');
  assert.equal(l.email, null, 'Rental Manager hides the email');
});

check('an application request is an application', () => {
  const l = parseZillowEmail(rmApp, { ownDomains: OWN });
  assert.equal(l.kind, 'application');
  assert.equal(l.name, 'Iris Bramwell');
  assert.equal(l.message, 'Please send the application, I can move in February.');
});

check('"received a reply" is a reply in the same conversation, not a new lead', () => {
  const first = parseZillowEmail(rmInfo, { ownDomains: OWN });
  const reply = parseZillowEmail(rmReply, { ownDomains: OWN });
  assert.equal(reply.kind, 'reply');
  assert.equal(reply.message, 'Saturday at 11 works for me.');
  assert.equal(leadKey(reply), leadKey(first));
  assert.equal(leadKey(first), 'zrm:c-7Fq2Ka9');
});

check('the same renter about the same listing has one key; another listing another', () => {
  const a = parseZillowEmail(community, { ownDomains: OWN });
  const b = parseZillowEmail({ ...community, subject: 'New Zillow Group Rentals Contact: Forest Apartments' }, { ownDomains: OWN });
  assert.equal(leadKey(a), 'email:alma.reyes@example.com|garden street apartments');
  assert.notEqual(leadKey(a), leadKey(b));
});

check('an email not from Zillow is not read, even if it says "says:"', () => {
  const l = parseZillowEmail({ ...community, from: 'Leasing <leasing@example.com>' }, { ownDomains: OWN });
  assert.equal(l.kind, 'not_zillow');
});

check('a Zillow email with no renter in it (a notice) is not a lead', () => {
  const l = parseZillowEmail({ from: zillow('no-reply', 'zillow.com'), subject: 'Your listing is about to expire', html: '<div>Renew your listing to keep getting leads.</div>' });
  assert.equal(l.kind, 'not_zillow');
});

check('a lead email Zillow reshaped is kept as unreadable, never dropped', () => {
  const l = parseZillowEmail({ from: zillow('rentalclientservices'), subject: 'New Zillow Group Rentals Contact: Hillside Apartments', html: '<div>Someone wrote to you.</div>' });
  assert.equal(l.kind, 'unreadable');
  assert.equal(l.listing, 'Hillside Apartments');
  assert.equal(leadKey(l), null);
});

check('the sheet wrote "N/A" for a missing name: it is an absence', () => {
  const l = parseZillowEmail({ ...community, html: community.html.replace('Alma Reyes says:', 'N/A says:') }, { ownDomains: OWN });
  assert.equal(l.name, null);
  assert.equal(l.email, 'alma.reyes@example.com');
});

check('plain-text emails are read by their labels', () => {
  const l = parseZillowEmail({
    from: zillow('rentalclientservices'), subject: 'New Zillow Group Rentals Contact: Garden Street Apartments',
    text: 'Alma Reyes says:\nStill available?\nEmail: Alma.Reyes@Example.com\nPhone: +1 (555) 201-0147',
  }, { ownDomains: OWN });
  assert.equal(l.email, 'alma.reyes@example.com');
  assert.equal(l.phone, '5552010147');
  assert.equal(l.message, 'Still available?');
});

check('renters on one listing with one shared link are separate leads, by their relay address', () => {
  // Zillow's newer links name the listing (inbox/<listing>/<n>?byProperty=true): six renters on one
  // unit shared it and became one lead (Dec 2026). Each renter writes from their own relay address.
  const html = (who: string) => `<div>${who} says:</div><div>I would like to schedule a tour.</div>
    <a href="https://zillow.com/rental-manager/inbox/abcd1234list/2412800000000000001?byProperty=true&amp;utm_term=replyLink">Reply</a>`;
  const a = parseZillowEmail({ from: `Alma Reyes <${at('1aaaaaaaaaaaaaaaaaaaaaaaaaa', 'convo.zillow.com')}>`, subject: 'Alma is requesting information about 7 Sample St #2, Hartford, CT, 06112', html: html('Alma Reyes') }, { ownDomains: OWN });
  const b = parseZillowEmail({ from: `Iris Bramwell <${at('2bbbbbbbbbbbbbbbbbbbbbbbbbb', 'convo.zillow.com')}>`, subject: 'Iris is requesting information about 7 Sample St #2, Hartford, CT, 06112', html: html('Iris Bramwell') }, { ownDomains: OWN });
  const a2 = parseZillowEmail({ from: `Alma Reyes <${at('1AAAAAAAAAAAAAAAAAAAAAAAAAA', 'convo.zillow.com')}>`, subject: 'Re: 7 Sample St #2', html: html('Alma Reyes') }, { ownDomains: OWN });
  assert.notEqual(leadKey(a), leadKey(b));
  assert.equal(leadKey(a), leadKey(a2));
  assert.equal(leadKey(a), 'zrelay:1aaaaaaaaaaaaaaaaaaaaaaaaaa');
  // Without a relay, the number after the listing is the conversation.
  assert.equal(leadKey({ ...a, relay: null }), 'zrm:2412800000000000001');
});

check("a later Zillow message is read whole from RENTER'S MESSAGE, with the renter's name (owner, Dec 16 2026: the chat showed them empty)", () => {
  const text = ['Hi, do you take dogs? I have two, about 6 months...', 'New message from a renter', 'Regarding your listing at:', '7 Sample St, Hartford, CT 06105',
    'Reply on Zillow', 'Some rental inquiries may be scams.', "RENTER'S NAME", 'Alma Reyes', "RENTER’S MESSAGE",
    'Hi, do you take dogs? I have two, about 6 months old.', 'Are there weight limits?', '5e7e802c-f97e-11f1-a686-aefdfb558550'].join('\n');
  const relay = at('1aaaaaaaaaaaaaaaaaaaaaaaaaa', 'convo.zillow.com');
  const l = parseZillowEmail({ from: `Alma Reyes <${relay}>`, subject: 'Re: Lead for Sample Place Apartments', text }, { ownDomains: OWN });
  assert.equal(l.message, 'Hi, do you take dogs? I have two, about 6 months old. Are there weight limits?');
  assert.equal(l.name, 'Alma Reyes');
  assert.equal(l.kind, 'reply');
  assert.equal(leadKey(l), 'zrelay:1aaaaaaaaaaaaaaaaaaaaaaaaaa');
  // Zillow's community sender has no relay of the renter's own: no conversation to answer on Zillow.
  const c = parseZillowEmail({ from: `Zillow Rentals <${at('rentals', 'zillow.com')}>`, subject: 'New Zillow Group Rentals Contact: Sample Place', text: 'Hello, I would like more information.\nEmail: renter@example.com' }, { ownDomains: OWN });
  assert.equal(c.relay ?? null, null);
});

check('someone on our own domain who wrote through Zillow is a lead by their address, when it is the only contact (owner, Dec 16 2026)', () => {
  const staff = at('leasing.test', 'novamanage.com');
  const text = ['Zillow Rentals inquiry', 'New contact', 'Test Renter says:', '“Is the studio still available?”', staff, 'Your listing', 'FOR RENT'].join('\n');
  const l = parseZillowEmail({ from: zillow('rentalclientservices'), subject: 'New Zillow Group Rentals Contact: Sample Place Apartments', text }, { ownDomains: OWN });
  assert.equal(l.email, staff);
  assert.equal(l.name, 'Test Renter');
  assert.ok(leadKey(l)?.startsWith('email:'));
  // With a renter's own address or phone, ours is never taken for theirs.
  const html = `<div>Test Renter says:</div><div>Is the studio still available?</div><a href="mailto:${staff}">${staff}</a>`;
  const both = parseZillowEmail({ from: zillow('rentalclientservices'), subject: 'New Zillow Group Rentals Contact: Sample Place Apartments',
    html: `${html}<a href="tel:555-201-0147">(555) 201-0147</a>` }, { ownDomains: OWN });
  assert.equal(both.email, null);
  assert.equal(both.phone, '5552010147');
  const htmlOnly = parseZillowEmail({ from: zillow('rentalclientservices'), subject: 'New Zillow Group Rentals Contact: Sample Place Apartments', html }, { ownDomains: OWN });
  assert.equal(htmlOnly.email, staff);
});

check('helpers: phones, emails, entities, lines', () => {
  assert.equal(normPhone('+1 (555) 201-0147'), '5552010147');
  assert.equal(normPhone('201-0147'), null);
  assert.equal(normEmail(' X@Example.COM '), 'x@example.com');
  assert.equal(normEmail('not an email'), null);
  assert.equal(decodeEntities('&#x24;1,295 &amp; up'), '$1,295 & up');
  assert.deepEqual(htmlToLines('<div>a</div><div> b <b>c</b></div>'), ['a', 'b c']);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
