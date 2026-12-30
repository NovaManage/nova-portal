/**
 * Seeds the TEST project's Leasing module with invented leads at the volume and shape of the leasing
 * inbox (owner, Dec 4 2026: Zillow is the one listing site; the team also adds calls, texts, emails
 * and walk-ins by hand):
 *   - a year of leads up to now, about nine Zillow inquiries a day (more in spring and summer) and one
 *     lead in seven added by hand;
 *   - each worked as the team works them: most answered within the hour, some late, a third never
 *     reaching a showing; older leads closed (moved in, or lost with a reason), recent ones still open,
 *     a few renters who wrote again in Zillow, a handful of new ones waiting right now;
 *   - every lead's timeline (the Zillow email, calls, texts, stage changes, agent changes);
 *   - one Zillow listing per unit type at the seed's properties (some not tied to a property yet),
 *     six agents covering them, the inbox address (an invented one) and two weeks of inbox reads,
 *     with two emails the reader couldn't read;
 *   - every unit of the seed's Rent Manager properties (location 900), placed in its part and building by
 *     address as the Rent Manager read places them: most occupied, about one in twenty vacant, a few on
 *     notice or held for an applicant; asking rents by size; the team's floor and access notes on some,
 *     two held back; and two weeks of unit reads.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-leasing.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-leasing.mts --remove
 *
 * Run after seed-insurance.mts (it names its properties). Marker: uuids 5eed0e10… (leads), 5eed0e11…
 * (events), 5eed0e12… (listings), 5eed0e13… (agents), 5eed0e14… (inbox reads), 5eed0e15… (units, whose
 * facts go with them), 5eed0e16… (unit reads); skipped emails' ids start
 * "seed"; the settings row goes back to empty on --remove.
 */
import { LIVED_IN, client, insertAll, personName, removeChangeLog, removeWhere, removing, report, rng, sid, bySid } from './_seed-lib.mts';
import { DEFAULT_LOST_REASONS } from '@/lib/leasing-core';
import { placeUnit, readTypeAlone, readUnitType } from '@/lib/leasing-units-core';
import { buildingStreet, placeKey } from '@/lib/leasing-places-core';

const db = client();
const r = rng(5150);
const T = { lead: 0x0e10, event: 0x0e11, listing: 0x0e12, agent: 0x0e13, run: 0x0e14, unit: 0x0e15, unitRead: 0x0e16,
  showing: 0x0e17, call: 0x0e18, job: 0x0e19, actEvent: 0x0e1a, utype: 0x0e1b, offer: 0x0e1c, place: 0x0e1d, reply: 0x0e1e, replyEvent: 0x0e1f, reading: 0x0e20, readThread: 0x0e21, knowledge: 0x0e22, broker: 0x0e23, unitBroker: 0x0e24, unitDeal: 0x0e25 } as const;
const TABLES = ['leasing_leads', 'leasing_events', 'leasing_listings', 'leasing_agents', 'leasing_agent_properties', 'leasing_settings', 'leasing_inbox_runs', 'leasing_inbox_skipped',
  'leasing_units', 'leasing_unit_facts', 'leasing_unit_reads', 'leasing_showings', 'leasing_calls', 'leasing_lead_rm', 'leasing_job_runs', 'leasing_unit_types', 'leasing_offers',
  'leasing_places', 'leasing_autoreplies', 'leasing_research_runs', 'leasing_research_threads', 'leasing_knowledge', 'leasing_brokers', 'leasing_unit_brokers', 'leasing_unit_broker_specials'];
const at = (box: string, domain: string) => `${box}${'@'}${domain}`;

async function remove() {
  const out: Record<string, number> = {};
  out.leasing_showings = await removeWhere(db, 'leasing_showings', bySid(T.showing));
  out.leasing_calls = await removeWhere(db, 'leasing_calls', bySid(T.call));
  out.leasing_lead_rm = await removeWhere(db, 'leasing_lead_rm', bySid(T.lead));
  out.leasing_job_runs = await removeWhere(db, 'leasing_job_runs', bySid(T.job));
  out.leasing_events = await removeWhere(db, 'leasing_events', bySid(T.event));
  out.leasing_events += await removeWhere(db, 'leasing_events', bySid(T.actEvent));
  out.leasing_events += await removeWhere(db, 'leasing_events', bySid(T.replyEvent));
  out.leasing_autoreplies = await removeWhere(db, 'leasing_autoreplies', bySid(T.reply));
  out.leasing_knowledge = await removeWhere(db, 'leasing_knowledge', bySid(T.knowledge));
  out.leasing_research_threads = await removeWhere(db, 'leasing_research_threads', bySid(T.readThread));
  out.leasing_research_runs = await removeWhere(db, 'leasing_research_runs', bySid(T.reading));
  out.leasing_leads = await removeWhere(db, 'leasing_leads', bySid(T.lead));
  out.leasing_agent_properties = await removeWhere(db, 'leasing_agent_properties', bySid(T.agent, 'agent_id'));
  out.leasing_agents = await removeWhere(db, 'leasing_agents', bySid(T.agent));
  out.leasing_listings = await removeWhere(db, 'leasing_listings', bySid(T.listing));
  out.leasing_inbox_runs = await removeWhere(db, 'leasing_inbox_runs', bySid(T.run));
  out.leasing_inbox_skipped = await removeWhere(db, 'leasing_inbox_skipped', (q) => q.like('gmail_id', 'seed%'));
  out.leasing_offers = await removeWhere(db, 'leasing_offers', bySid(T.offer));
  out.leasing_unit_broker_specials = await removeWhere(db, 'leasing_unit_broker_specials', bySid(T.unitDeal));
  out.leasing_unit_brokers = await removeWhere(db, 'leasing_unit_brokers', bySid(T.unitBroker));
  out.leasing_unit_facts = await removeWhere(db, 'leasing_unit_facts', bySid(T.unit));
  out.leasing_units = await removeWhere(db, 'leasing_units', bySid(T.unit));
  out.leasing_brokers = await removeWhere(db, 'leasing_brokers', bySid(T.broker));
  out.leasing_places = await removeWhere(db, 'leasing_places', bySid(T.place));
  out.leasing_unit_reads = await removeWhere(db, 'leasing_unit_reads', bySid(T.unitRead));
  out.leasing_unit_types = await removeWhere(db, 'leasing_unit_types', bySid(T.utype));
  const { error } = await db.from('leasing_settings').update({ mailbox: null, import_label: 'Portal/Imported', first_contact_minutes: 60, follow_up_days: 2,
    lost_reasons: DEFAULT_LOST_REASONS, not_renter_senders: [], autoreply_draft: false, autoreply_send: false, autoreply_since: null,
    autoreply_sources: ['zillow', 'website', 'email'], signature_closing: 'Best regards,', signature_company: 'Nova Realty Management',
    signature_phone: null, signature_website: null, signature_email: null, signature_address: null, signature_fax: null }).eq('id', 1);
  if (error) throw new Error(error.message);
  out.leasing_settings = 1;
  out.change_log = await removeChangeLog(db, TABLES);
  return out;
}

async function seed() {
  const { data: props, error } = await db.from('properties').select('id, name').in('name', LIVED_IN.map((p) => p.name));
  if (error) throw new Error(error.message);
  if (!props?.length) throw new Error('No seed properties: run seed-insurance.mts first.');
  const byName = new Map(props.map((p) => [p.name, p.id]));
  const homes = LIVED_IN.filter((p) => byName.has(p.name));

  // Listings: one or two unit types per property, as Zillow names them ("2 Bed, 1 Bath at Cedar Hill Apartments").
  const listings: any[] = [];
  homes.forEach((p, i) => {
    const types = p.units > 20 ? ['1 Bed, 1 Bath', '2 Beds, 1 Bath'] : [p.units > 6 ? '2 Beds, 1 Bath' : '3 Beds, 1.5 Baths'];
    for (const t of types) listings.push({ id: sid(T.listing, listings.length + 1), name: `${t} at ${p.name}, ${p.street}`,
      // One listing in eight is new and not tied to its property yet, as the inbox leaves them.
      property_id: (listings.length % 8 === 5) ? null : byName.get(p.name), first_seen_at: new Date(Date.now() - (300 - i) * 86_400_000).toISOString(),
      last_seen_at: new Date().toISOString(), home: p.name });
  });

  // Working hours: weekdays, a Tuesday-to-Saturday week, part-time days, and one agent with none set yet.
  const hrs = (a: string, b: string) => [a, b];
  const HOURS: any[] = [
    { mon: hrs('10:00', '17:00'), tue: hrs('10:00', '17:00'), wed: hrs('10:00', '17:00'), thu: hrs('10:00', '17:00'), fri: hrs('10:00', '17:00') },
    { tue: hrs('09:00', '17:00'), wed: hrs('09:00', '17:00'), thu: hrs('09:00', '17:00'), fri: hrs('09:00', '17:00'), sat: hrs('10:00', '14:00') },
    { mon: hrs('12:00', '19:00'), wed: hrs('12:00', '19:00'), fri: hrs('12:00', '19:00') },
    { mon: hrs('09:30', '16:30'), tue: hrs('09:30', '16:30'), thu: hrs('09:30', '16:30'), sat: hrs('10:00', '15:00'), sun: hrs('11:00', '15:00') },
    null,
  ];
  // Six agents, each covering a share of the properties; one paused (not taking leads), and a seventh taken off the team.
  const agents = Array.from({ length: 7 }, (_, i) => {
    const name = personName(r).split(' & ')[0];
    return { id: sid(T.agent, i + 1), name, email: at(name.toLowerCase().replace(/[^a-z]+/g, '.'), 'example.com'),
      phone: `555${String(2000100 + i * 37).slice(0, 7)}`, active: i < 5, sort: i + 1, hours: HOURS[i % HOURS.length],
      // Their signature: a title, and an extension on the leasing line for most.
      title: i % 3 === 2 ? 'Leasing Agent' : 'Leasing Coordinator', phone_ext: i % 4 === 3 ? null : String(110 + i),
      removed_at: i === 6 ? new Date(Date.now() - 20 * 86_400_000).toISOString() : null };
  });
  const covers: any[] = [];
  homes.forEach((p, i) => { covers.push({ agent_id: agents[i % 5].id, property_id: byName.get(p.name) }); if (i % 3 === 0) covers.push({ agent_id: agents[(i + 2) % 5].id, property_id: byName.get(p.name) }); });
  const agentFor = (propertyId: string | null) => {
    const c = covers.filter((x) => x.property_id === propertyId);
    return c.length ? r.pick(c).agent_id : null;
  };

  // A year of leads up to now.
  const now = Date.now();
  const leads: any[] = [];
  const events: any[] = [];
  let ev = 0;
  const addEvent = (leadId: string, t: number, kind: string, body: string | null, detail: any, by: 'inbox' | 'person' = 'person') =>
    events.push({ id: sid(T.event, ++ev), lead_id: leadId, at: new Date(t).toISOString(), kind, body, detail, source: by,
      gmail_id: by === 'inbox' ? `seed${String(ev).padStart(10, '0')}` : null,
      email: by === 'inbox' ? { from: `Zillow Rentals <${at('rentals', 'zillow.com')}>`, to: at('leasing', 'example.com'),
        subject: kind === 'zillow_reply' ? 'New message from a renter' : `New inquiry: ${detail?.listing ?? 'your listing'}`,
        text: `A renter sent a message about ${detail?.listing ?? 'your listing'}.\n\n${body ?? ''}\n\nReply to this email or answer in Zillow.\n\nZillow Rentals` } : null });
  const QUESTIONS = ['Is this still available?', 'Hi, I’d like to schedule a viewing this weekend if possible.', 'Do you accept Section 8?',
    'Are pets allowed? I have a small dog.', 'What is the move-in cost? First, last and security?', 'Is heat included in the rent?',
    'Is there parking? We have two cars.', 'Can I see it after 5 PM on a weekday?', 'Is the unit on the first floor? My mother uses a walker.',
    'Is there laundry in the building?', 'How long is the lease? I need something by the first of the month.'];
  const ABOUT = [{ 'Credit score': '650-699', Income: '$4,200/mo', Pets: 'No pets', 'Move-in': 'In 30 days' },
    { 'Credit score': '580-619', Income: '$3,100/mo', Pets: 'Dog', 'Lease length': '12 months' },
    { 'Credit score': '700+', Occupants: '2', 'Move-in': 'Next month' }, null, null];
  const CALL = ['Left a voicemail.', 'Spoke with them; wants to see it Saturday.', 'No answer, texted the address.', 'Asked about the deposit; sent the application link.'];

  let n = 0;
  for (let day = 365; day >= 0; day--) {
    const date = new Date(now - day * 86_400_000);
    const month = date.getUTCMonth();
    const busy = month >= 3 && month <= 7 ? 1.35 : month >= 10 || month <= 1 ? 0.7 : 1;
    const count = Math.max(0, Math.round((r.int(6, 12)) * busy));
    for (let k = 0; k < count; k++) {
      // Spread over New York's day (8 AM to 10 PM), in UTC; today's stop at now.
      const t = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 13 + r.int(0, 14), r.int(0, 59));
      if (t > now - 4 * 60_000) continue;
      const id = sid(T.lead, ++n);
      const manual = r.chance(1 / 7);
      const source = manual ? r.weighted([['phone', 5], ['walk_in', 2], ['text', 3], ['email', 2], ['referral', 1], ['other_site', 1], ['calendar', 2]] as const) : 'zillow';
      const listing = manual ? null : r.pick(listings);
      const propertyId = listing ? listing.property_id : r.chance(0.7) ? byName.get(r.pick(homes).name)! : null;
      const name = r.chance(0.92) ? personName(r) : null;
      const box = (name ?? 'renter').toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
      const email = source === 'zillow' || r.chance(0.4) ? at(`${box}${n % 97}`, r.pick(['example.com', 'example.net', 'example.org'])) : null;
      const phone = r.chance(source === 'zillow' ? 0.75 : 0.95) ? `555${String(2000000 + ((n * 7919) % 8000000)).padStart(7, '0')}` : null;
      const ageDays = (now - t) / 86_400_000;
      const message = source === 'zillow' ? r.pick(QUESTIONS) : r.chance(0.6) ? r.pick(['Looking for a 2 bedroom by the 1st.', 'Walked in asking about anything available on the first floor.',
        'Called about the sign out front.', 'Referred by a current tenant.', 'Wants a 1 bedroom under $1,400.']) : null;

      // How it went: answered after a while, then maybe a showing, an application, a move-in, or lost.
      const answerMin = source === 'phone' || source === 'walk_in' ? 0 : r.weighted([[r.int(4, 55), 6], [r.int(61, 240), 3], [r.int(300, 1800), 1]] as const);
      const answered = ageDays * 1440 > answerMin && !(ageDays < 0.25 && r.chance(0.5));
      let stage = answered ? 'contacted' : 'new';
      let lost: string | null = null;
      const roll = r.next();
      if (answered && ageDays > 3) {
        if (roll < 0.34) stage = ageDays > 10 ? 'lost' : 'contacted';
        else if (roll < 0.62) stage = ageDays > 20 ? 'lost' : 'booked';
        else if (roll < 0.78) stage = ageDays > 25 ? 'lost' : 'showed';
        else if (roll < 0.88) stage = ageDays > 40 ? 'moved' : 'applied';
        // From approval to the keys: some approved, some with the lease out or signed, some paid and waiting to move in.
        else if (roll < 0.93) stage = ageDays > 30 ? 'moved' : r.weighted([['approved', 3], ['lease_sent', 2], ['lease_signed', 1], ['paid', 1]] as const);
        else stage = ageDays > 14 ? 'lost' : 'contacted';
      }
      if (stage === 'lost') lost = r.weighted(DEFAULT_LOST_REASONS.map((x, i) => [x, [6, 4, 3, 2, 2, 2, 1][i] ?? 1] as const));
      const agent = agentFor(propertyId) ?? (r.chance(0.5) ? agents[r.int(0, 4)].id : null);
      const first = answered ? t + answerMin * 60_000 : null;
      const lastAct = Math.min(now - 60_000, (first ?? t) + (stage === 'new' ? 0 : r.int(0, 6) * 86_400_000));
      // A renter who wrote again and was not answered: a few of the open, recent ones.
      const waiting = ['contacted', 'booked', 'showed'].includes(stage) && ageDays < 9 && r.chance(0.08) ? Math.min(now - 30 * 60_000, lastAct + 3 * 3600_000) : null;

      // One Zillow lead in ten came through Zillow Rental Manager: a relay address and no email of their own, so it is
      // answered in the Zillow conversation (Dec 16 2026). The relay is invented, on Zillow's relay domain.
      const relay = source === 'zillow' && r.chance(0.1) ? Array.from({ length: 20 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[r.int(0, 35)]).join('') : null;
      leads.push({
        id, lead_key: relay ? `zrelay:${relay}` : source === 'zillow' ? `seed:${n}` : null, source, source_detail: relay ? 'Zillow Rental Manager' : source === 'zillow' ? 'Zillow community listing'
          : source === 'other_site' ? 'Facebook Marketplace' : source === 'referral' ? 'A current tenant' : null,
        listing_id: listing?.id ?? null, property_id: propertyId, name, email: relay ? null : email, phone, message, about: source === 'zillow' ? r.pick(ABOUT) : null,
        conversation_url: null, stage, lost_reason: lost, agent_id: agent, received_at: new Date(t).toISOString(),
        first_contact_at: first ? new Date(first).toISOString() : null, last_activity_at: new Date(Math.max(lastAct, waiting ?? 0, t)).toISOString(),
        waiting_since: waiting ? new Date(waiting).toISOString() : null, created_at: new Date(t).toISOString(),
        // Their earlier calls, emails and texts already looked up, as the readers leave a lead.
        history_calls_at: new Date(t).toISOString(), history_emails_at: new Date(t).toISOString(), history_texts_at: new Date(t).toISOString(),
      });

      // Its timeline.
      if (source === 'zillow') addEvent(id, t, 'zillow', message, { title: 'Zillow inquiry', listing: listing?.name ?? null, format: 'community' }, 'inbox');
      else addEvent(id, t, source === 'phone' ? 'call' : source === 'walk_in' ? 'visit' : source === 'text' ? 'text' : source === 'email' ? 'email' : 'note', message,
        { title: 'Added by hand', source });
      if (first && source !== 'phone' && source !== 'walk_in') {
        addEvent(id, first, r.weighted([['call', 5], ['text', 3], ['answered', 3], ['email', 1]] as const), r.pick(CALL), null);
        addEvent(id, first, 'stage', null, { from: 'new', to: 'contacted' });
      }
      // A Zillow conversation both ways on a relay lead (owner, Dec 16 2026: chats in the portal): our answer sent to their
      // relay address, which Zillow posts into the chat, and often their answer back.
      if (relay && first) {
        addEvent(id, first + 60_000, 'email', r.pick(['Hi! Yes, it is still available. Would you like to see it this week?',
          'Thanks for reaching out. Heat and hot water are included. When would you like to come by?',
          'Hello, it is available now. Showings are weekdays until 6 PM and Saturday mornings.']),
          { title: 'Replied on Zillow', direction: 'out', via: 'zillow', portal: true, subject: `Re: ${listing?.name ?? 'your Zillow inquiry'}` });
        if (r.chance(0.7)) addEvent(id, first + r.int(20, 600) * 60_000, 'zillow_reply',
          r.pick(['Great, could I come Thursday after work?', 'Saturday at 10 would be perfect.', 'Thank you! Is a small cat OK?']), { title: 'New Zillow message' }, 'inbox');
      }
      const path = ['contacted', 'booked', 'showed', 'applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved'];
      const reach = path.indexOf(stage);
      // Each step a day or a few after the one before, never before it (a seed had Lease sent before Approved).
      let stepAt = first ?? t;
      for (let s = 1; s <= reach; s++) {
        stepAt += r.int(1, 3) * 86_400_000;
        addEvent(id, Math.min(now - (reach - s + 1) * 60_000, stepAt), 'stage', null, { from: path[s - 1], to: path[s] });
      }
      if (stage === 'lost') addEvent(id, lastAct, 'stage', lost, { from: 'contacted', to: 'lost' });
      if (waiting) addEvent(id, waiting, 'zillow_reply', r.pick(['Any update?', 'Is Saturday still OK?', 'I sent the application, did you get it?']),
        { title: 'New Zillow message' }, 'inbox');
    }
  }

  // Two weeks of inbox reads (the last few hours every five minutes would be thousands; one a day is enough to show the list).
  const runs = Array.from({ length: 14 }, (_, i) => {
    const s = now - i * 86_400_000 - 7 * 60_000;
    const failed = i === 6;
    return { id: sid(T.run, i + 1), trigger: i === 2 ? 'person' : 'schedule', status: failed ? 'failed' : 'done',
      started_at: new Date(s).toISOString(), finished_at: new Date(s + 9_000).toISOString(),
      counts: failed ? null : { read: r.int(0, 3), leads: r.int(0, 2), messages: r.int(0, 1), skipped: 0, unreadable: 0, archived: 0, archiveFailed: 0 },
      error: failed ? 'Google could not be reached: fetch failed' : null };
  });
  const skipped = [
    { gmail_id: 'seed0000000001', received_at: new Date(now - 26 * 3600_000).toISOString(), from_addr: `Zillow Rentals <${at('rentals', 'zillow.com')}>`,
      subject: 'Your listing has a new question', reason: 'unreadable' },
    { gmail_id: 'seed0000000002', received_at: new Date(now - 3 * 86_400_000).toISOString(), from_addr: `Zillow <${at('no-reply', 'zillow.com')}>`,
      subject: 'Renter shared their profile with you', reason: 'unreadable' },
    { gmail_id: 'seed0000000003', received_at: new Date(now - 5 * 86_400_000).toISOString(), from_addr: `Zillow Rentals <${at('rentals', 'zillow.com')}>`,
      subject: 'Your weekly listing performance', reason: 'not_a_lead' },
    // An email from a renter, not from Zillow: listed with the start of what it says (Dec 10 2026).
    { gmail_id: 'seed0000000004', received_at: new Date(now - 1 * 86_400_000).toISOString(), from_addr: `Rita Renter <${at('rita.renter', 'example.net')}>`,
      subject: 'Two bedroom for February?', reason: 'other', snippet: 'Hi, do you have a two bedroom with parking available for February 1? I have a voucher. Thank you' },
    // From a sender setup lists as never a renter: kept, never listed.
    { gmail_id: 'seed0000000005', received_at: new Date(now - 2 * 86_400_000).toISOString(), from_addr: `An Outside Agent <${at('agent', 'agents.example.net')}>`,
      subject: 'Application for unit 2', reason: 'not_a_lead', why: 'sender' },
  ];

  const out: Record<string, number> = {};
  out.leasing_listings = await insertAll(db, 'leasing_listings', listings.map(({ home, ...l }) => l));
  out.leasing_agents = await insertAll(db, 'leasing_agents', agents);
  out.leasing_agent_properties = await insertAll(db, 'leasing_agent_properties', covers.filter((c, i, a) => a.findIndex((x) => x.agent_id === c.agent_id && x.property_id === c.property_id) === i));
  out.leasing_leads = await insertAll(db, 'leasing_leads', leads);
  out.leasing_events = await insertAll(db, 'leasing_events', events, 1000);
  out.leasing_inbox_runs = await insertAll(db, 'leasing_inbox_runs', runs);
  out.leasing_inbox_skipped = await insertAll(db, 'leasing_inbox_skipped', skipped);
  Object.assign(out, await seedUnits());
  Object.assign(out, await seedActivity(leads, agents, now));
  out.leasing_autoreplies = await seedReplies(leads, now);
  Object.assign(out, await seedReading(now));
  out.leasing_knowledge = await seedKnowledge();
  // Drafting on for the last three days (a person approves each); the signature filled in with invented details.
  const { error: e2 } = await db.from('leasing_settings').update({ mailbox: at('leasing', 'example.com'), not_renter_senders: ['agents.example.net'],
    autoreply_draft: true, autoreply_send: false, autoreply_since: new Date(now - 3 * 86_400_000).toISOString(),
    signature_phone: '(860) 555-0142', signature_website: 'novarealty.example.com', signature_address: '100 Example Street Hartford CT 06100',
    signature_fax: '(860) 555-0143', signature_company: 'Nova Realty Management LLC' }).eq('id', 1);
  if (e2) throw new Error(e2.message);
  out.leasing_settings = 1;
  return out;
}

/**
 * What the phone, calendar and Rent Manager reads would have left (release 3 to 5): showings for the
 * leads that got that far, calls on the leads' numbers and a few on the leasing line from numbers no
 * lead has, the Rent Manager prospect matched to each lead that applied, and the two jobs' runs.
 */
/** What the outcomes read keeps after approval: the lease packet and the deposit and first month. */
function closingOf(stage: string, applied: string) {
  const steps = ['approved', 'lease_sent', 'lease_signed', 'paid'];
  const k = steps.indexOf(stage);
  if (k < 0) return null;
  const day = (n: number) => new Date(Math.min(Date.now() - 3600_000, Date.parse(applied) + n * 86_400_000)).toISOString();
  const rent = Math.round(r.int(1100, 2100) / 5) * 500, deposit = rent;
  // A paid lead paid both; a signed one often the deposit only; before that, nothing yet or nothing charged.
  const depositPaid = k >= 3 ? deposit : k === 2 && r.chance(0.6) ? deposit : 0;
  const rentPaid = k >= 3 ? rent : 0;
  return {
    lease: { sent_at: k >= 1 ? day(3) : null, signed_at: k >= 2 ? day(5) : null },
    pay: k >= 1 ? { deposit_cents: deposit, deposit_paid_cents: depositPaid, rent_cents: rent, rent_expected_cents: rent, rent_paid_cents: rentPaid,
      deposit_ok: depositPaid >= deposit, rent_ok: rentPaid >= rent } : null,
    offer_cents: null, read_at: new Date(Date.now() - 40 * 60_000).toISOString(),
  };
}

async function seedActivity(leads: any[], agents: any[], now: number) {
  const { data: units, error } = await db.from('leasing_units').select('id, property_id, status').gte('id', sid(T.unit, 0)).lte('id', sid(T.unit, 999_999_999_999));
  if (error) throw new Error(error.message);
  const open = (units ?? []).filter((u: any) => u.status === 'vacant' || u.status === 'notice');
  const unitFor = (propertyId: string | null) => { const m = open.filter((u: any) => u.property_id === propertyId); return m.length && r.chance(0.8) ? r.pick(m).id : null; };
  const ny = (t: number, hour: number, min: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour + 5, min); };
  const showings: any[] = [], calls: any[] = [], rm: any[] = [], events: any[] = [];
  let sh = 0, cn = 0, ev = 0;
  const event = (lead_id: string, t: number, kind: string, source: string, detail: any, ext: string | null, more: any = {}) =>
    events.push({ id: sid(T.actEvent, ++ev), lead_id, at: new Date(t).toISOString(), kind, source, body: null, detail, ext_id: ext, ...more });
  const MAILS_OUT = ['Thanks for asking about the apartment. It is still available. Would Saturday at 11 or Monday at 5 work to see it?',
    'Here is the application link. It takes about ten minutes; the fee is $50 per adult.', 'Just checking in: are you still looking? We have a 2 bedroom opening on the first.'];
  const MAILS_IN = ['Saturday at 11 works. Is there parking on the street?', 'I filled it out last night, did it come through?', 'Yes, still looking. Can I see it this week after work?'];
  const TEXTS_OUT = ['Hi, this is the leasing office about the apartment you asked about. When is a good time to call?', 'Confirming your showing tomorrow at 11. Text back if you need to move it.',
    'The application link is in your email.'];
  const TEXTS_IN = ['Tomorrow after 5 is good', 'See you then', 'Got it, thanks!', 'Running 10 min late'];
  const VOICEMAILS = ['hi I am calling about the apartment on your listing is it still available please call me back thanks',
    'hello this is about the showing tomorrow I need to move it to the afternoon if possible call me back'];
  const SUMMARY_OUT = ['Told them the apartment is still available and offered Saturday at 11 or Monday at 5 to see it.',
    'Sent the application link; about ten minutes to fill in, $50 per adult.', 'Asked whether they are still looking and offered a 2 bedroom opening on the first.'];
  const SUMMARY_IN = ['Saturday at 11 works for them; they asked about street parking.', 'Says they sent the application last night and asks whether it came through.',
    'Still looking and wants to see it this week after work.'];
  const CALL_SUMMARIES = [
    { summary: 'The renter asked whether the 2 bedroom is still available and about the rent. The agent confirmed it is and offered a showing Saturday morning.', bullets: ['Still available', 'Showing offered Saturday at 11'], purpose: 'Leasing inquiry', sentiment: 'positive' },
    { summary: 'The renter called to move tomorrow’s showing to the afternoon. The agent moved it to 4 PM.', bullets: ['Showing moved to 4 PM'], purpose: 'Reschedule', sentiment: 'neutral' },
    { summary: 'The renter asked about the application fee and what documents are needed. The agent explained the fee and that pay stubs and ID are required.', bullets: ['Fee $50 per adult', 'Needs pay stubs and ID'], purpose: 'Application question', sentiment: 'neutral' },
    { summary: 'The agent followed up after the showing; the renter liked the unit but is comparing one more place and will decide by Friday.', bullets: ['Decision by Friday'], purpose: 'Follow-up', sentiment: 'positive' },
  ];
  let mn = 0, tn = 0;
  const AGENT_EXT = agents.slice(0, 6).map((a: any) => a.name.split(' ')[0]);
  const LINES = ['5550100200', '5550100300'];
  const RM_STAGE: Record<string, string> = { applied: 'Application Completed', approved: 'Application Approved', lease_sent: 'Application Approved',
    lease_signed: 'Lease Completed', paid: 'Ready for Move In', moved: 'Lease Completed' };

  for (const l of leads) {
    const t = Date.parse(l.received_at);
    const first = l.first_contact_at ? Date.parse(l.first_contact_at) : null;
    const reached = ['booked', 'showed', 'applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved'].includes(l.stage);
    // Showings: one for each lead that booked; lost ones sometimes had one that they missed or cancelled.
    if (first && (reached || (l.stage === 'lost' && r.chance(0.35)))) {
      let day = first + r.int(1, 4) * 86_400_000;
      let status = l.stage === 'booked' ? 'booked' : l.stage === 'lost' ? r.weighted([['no_show', 3], ['cancelled', 2]] as const) : 'showed';
      // A booked lead's showing is still ahead (some of them today); one that went past is waiting for its result.
      if (status === 'booked') day = now + r.int(-1, 6) * 86_400_000;
      const start = ny(day, r.int(10, 17), r.pick([0, 15, 30, 45]));
      const len = r.pick([30, 30, 30, 45, 60]);
      // Every seventh showing to come is of two units at the property (owner, Dec 14 2026), and lasts twice as long. Picked
      // without the random stream, so the rest of the seed stays as it was.
      const u1 = unitFor(l.property_id);
      const u2 = u1 && status === 'booked' && (sh + 1) % 7 === 0 ? open.find((u: any) => u.property_id === l.property_id && u.id !== u1)?.id ?? null : null;
      const ids = u1 ? (u2 ? [u1, u2] : [u1]) : [];
      showings.push({ id: sid(T.showing, ++sh), lead_id: l.id, agent_id: l.agent_id, unit_id: u1, unit_ids: ids, gap_minutes: ids.length > 1 ? 0 : null, starts_at: new Date(start).toISOString(),
        ends_at: new Date(start + len * Math.max(1, ids.length) * 60_000).toISOString(), status, note: r.chance(0.2) ? r.pick(['Bring the key to the side door.', 'They are coming with a co-signer.', 'Ask about the parking spot.']) : null,
        google_event_id: r.chance(0.95) ? `seed${sh}` : null, calendar_error: null, created_at: new Date(first).toISOString(), updated_at: new Date(first).toISOString() });
      if (showings.at(-1).google_event_id === null) showings.at(-1).calendar_error = 'The leasing calendar could not be reached; book it there by hand.';
      // A share were put on the leasing calendar by hand and read from it (lib/leasing-calendar-import.ts).
      else if (l.source === 'calendar' || r.chance(0.2)) showings.at(-1).note = r.chance(0.3) ? 'Also asked to see 2-B4. From the leasing calendar.' : 'From the leasing calendar.';
    }
    // Calls: on most leads with a phone number, the agent calling out, and some calling in.
    if (l.phone && first && r.chance(0.8)) {
      const n = r.int(1, 3);
      for (let k = 0; k < n; k++) {
        const at = Math.min(now - 5 * 60_000, first + k * r.int(1, 3) * 86_400_000 + r.int(0, 120) * 60_000);
        const incoming = k > 0 && r.chance(0.4);
        const status = incoming ? r.weighted([['answered', 7], ['missed', 2], ['voicemail', 1]] as const) : r.weighted([['answered', 6], ['missed', 4]] as const);
        const talk = status === 'answered' ? r.int(12, 540) : 0;
        const id = sid(T.call, ++cn);
        calls.push({ id, tb_call_id: `seed${cn}`, at: new Date(at).toISOString(), direction: incoming ? 'incoming' : 'outgoing', outside_number: l.phone,
          line: r.pick(LINES), status, talk_sec: talk, leasing_queue: incoming && r.chance(0.7), agent_name: status === 'answered' || !incoming ? r.pick(AGENT_EXT) : null, lead_id: l.id });
        const c = calls.at(-1);
        const title = incoming ? (status === 'voicemail' ? 'Called and left a voicemail' : status === 'answered' && talk >= 10 ? `Called in, ${talk >= 60 ? `${Math.round(talk / 60)} min` : `${talk} sec`}` : 'Called; missed')
          : status === 'answered' ? `Called them, ${talk >= 60 ? `${Math.round(talk / 60)} min` : `${talk} sec`}` : 'Called them; no answer';
        event(l.id, at, 'call', 'telebroad', { title, direction: c.direction, status, talk_sec: talk, agent: c.agent_name, leasing_queue: c.leasing_queue,
          ...(status === 'voicemail' ? { vm: `seedvm${cn}`, transcript: r.pick(VOICEMAILS), vm_seconds: r.int(12, 70), mailbox: '102' } : {}),
          // Telebroad's AI summary, on most calls someone spoke on (lib/leasing-summaries.ts); the rest were never transcribed.
          ...(status === 'answered' && talk >= 30 ? (r.chance(0.7) ? { tr_done: 'yes', ...r.pick(CALL_SUMMARIES) } : { tr_done: 'none', tr_tries: 5 }) : { tr_done: 'none' }) }, `tb:${c.tb_call_id}`);
      }
    }
    // Emails both ways with a lead's own address (the team's from the leasing inbox), whole emails kept.
    if (l.email && first && r.chance(0.45)) {
      const k = r.int(0, MAILS_OUT.length - 1);
      const out = Math.min(now - 10 * 60_000, first + r.int(5, 90) * 60_000);
      const mailOut = { from: `Leasing <${at('leasing', 'example.com')}>`, to: `${l.name ?? 'Renter'} <${l.email}>`, subject: 'The apartment you asked about', text: `Hi,\n\n${MAILS_OUT[k]}\n\nThe leasing office` };
      // Some are written from the agent's own mailbox, which is read too.
      const own = l.agent_id && r.chance(0.35) ? agents.find((a) => a.id === l.agent_id) : null;
      if (own) mailOut.from = `${own.name} <${own.email}>`;
      // Most emails have their one-sentence summary; the newest wait for the next read to write one.
      event(l.id, out, 'email', 'inbox', { title: 'Emailed them', direction: 'out', subject: mailOut.subject, ...(own ? { mailbox: own.email.split('@')[0] } : {}),
        ...(now - out > 3_600_000 ? { summary: SUMMARY_OUT[k] } : {}) }, null,
        { body: MAILS_OUT[k], gmail_id: own ? `${own.email}:seedm${++mn}` : `seedm${++mn}`, email: mailOut });
      if (r.chance(0.6)) {
        const back = Math.min(now - 5 * 60_000, out + r.int(30, 600) * 60_000);
        const mailIn = { from: `${l.name ?? 'Renter'} <${l.email}>`, to: at('leasing', 'example.com'), subject: 'Re: The apartment you asked about',
          text: `${MAILS_IN[k]}\n\nThanks,\n${l.name ?? 'Renter'}\n(555) 201-0100\n\nSent from my phone\n\nOn a weekday, Leasing <${at('leasing', 'example.com')}> wrote:\n> ${MAILS_OUT[k]}` };
        event(l.id, back, 'email', 'inbox', { title: 'They emailed', direction: 'in', subject: mailIn.subject, ...(now - back > 3_600_000 ? { summary: SUMMARY_IN[k] } : {}) }, null, { body: MAILS_IN[k], gmail_id: `seedm${++mn}`, email: mailIn });
      }
    }
    // Texts both ways, as Telebroad's webhook leaves them.
    if (l.phone && first && r.chance(0.4)) {
      const n = r.int(1, 3);
      for (let k = 0; k < n; k++) {
        const t2 = Math.min(now - 3 * 60_000, first + k * r.int(20, 300) * 60_000);
        const mine = k % 2 === 0;
        event(l.id, t2, 'text', 'telebroad', { title: mine ? 'Texted them' : 'They texted', direction: mine ? 'out' : 'in', line: LINES[0] }, `tbsms:seed${++tn}`,
          { body: mine ? r.pick(TEXTS_OUT) : r.pick(TEXTS_IN) });
      }
    }
    // Rent Manager: every lead that applied has a prospect in its location (the seed's made-up 900).
    if (['applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved'].includes(l.stage)) {
      const applied = new Date(Math.min(now, (first ?? t) + r.int(3, 10) * 86_400_000)).toISOString().slice(0, 10);
      rm.push({ id: l.id, rm_location_id: 900, rm_prospect_id: 70000 + rm.length, matched_by: l.email && r.chance(0.7) ? 'email' : 'phone',
        rm_stage: RM_STAGE[l.stage], rm_status: l.stage === 'moved' ? 'Customer' : 'Prospect', applied_on: applied, created_on: applied,
        seen_at: new Date(now - 40 * 60_000).toISOString(), closing: closingOf(l.stage, applied) });
    }
  }
  // The leasing line: calls from numbers no lead has, the last three days; a few already set aside.
  for (let k = 0; k < 9; k++) {
    const at = now - r.int(20, 72 * 60) * 60_000;
    const status = r.weighted([['answered', 4], ['missed', 3], ['voicemail', 2]] as const);
    calls.push({ id: sid(T.call, ++cn), tb_call_id: `seed${cn}`, at: new Date(at).toISOString(), direction: 'incoming',
      outside_number: `555${String(3000000 + k * 4111).padStart(7, '0')}`, line: LINES[0], status, talk_sec: status === 'answered' ? r.int(20, 400) : 0,
      leasing_queue: true, agent_name: status === 'answered' ? r.pick(AGENT_EXT) : null, lead_id: null,
      dismissed_at: k >= 7 ? new Date(at + 3600_000).toISOString() : null });
  }
  // The two jobs: the phone read every five minutes (a day's worth shown as one a day), Rent Manager every two hours.
  const jobs: any[] = [];
  for (let i = 0; i < 14; i++) {
    const st = now - i * 86_400_000 - 3 * 60_000;
    jobs.push({ id: sid(T.job, jobs.length + 1), job: 'phone', trigger: 'schedule', status: i === 3 ? 'failed' : 'done', started_at: new Date(st).toISOString(),
      finished_at: new Date(st + 4_000).toISOString(), counts: i === 3 ? null : { calls: r.int(4, 30), leasingLine: r.int(2, 12), newNumbers: r.int(0, 3), onLeads: r.int(1, 8), contacts: r.int(0, 4) },
      error: i === 3 ? 'Telebroad could not be reached: fetch failed' : null });
    const so = now - i * 86_400_000 - 95 * 60_000;
    jobs.push({ id: sid(T.job, jobs.length + 1), job: 'outcomes', trigger: i === 5 ? 'person' : 'schedule', status: 'done', started_at: new Date(so).toISOString(),
      finished_at: new Date(so + 18_000).toISOString(), counts: { prospects: r.int(40, 90), matched: r.int(5, 20), applied: r.int(0, 3), approved: r.int(0, 2), moved: r.int(0, 2), problems: [] }, error: null });
  }
  for (let i = 0; i < 14; i++) {
    const se = now - i * 86_400_000 - 2 * 60_000;
    jobs.push({ id: sid(T.job, jobs.length + 1), job: 'email', trigger: 'schedule', status: 'done', started_at: new Date(se).toISOString(),
      finished_at: new Date(se + 6_000).toISOString(), counts: { emails: r.int(0, 9), voicemails: r.int(0, 3), history: { leads: i > 11 ? 20 : 0, emails: i > 11 ? r.int(10, 40) : 0 } }, error: null });
  }
  jobs.push({ id: sid(T.job, jobs.length + 1), job: 'texts', trigger: 'schedule', status: 'done', started_at: new Date(now - 13 * 86_400_000).toISOString(),
    finished_at: new Date(now - 13 * 86_400_000 + 40_000).toISOString(), counts: { conversations: 61, leads: 412, texts: 188 }, error: null });
  for (let i = 0; i < 12; i++) {
    const sc = now - i * 86_400_000 - 60_000;
    jobs.push({ id: sid(T.job, jobs.length + 1), job: 'texts', trigger: 'schedule', status: 'done', started_at: new Date(sc - 30_000).toISOString(),
      finished_at: new Date(sc - 25_000).toISOString(), counts: { conversations: r.int(0, 6), leads: 0, texts: r.int(0, 9) }, error: null });
    jobs.push({ id: sid(T.job, jobs.length + 1), job: 'calendar', trigger: i === 11 ? 'person' : 'schedule', status: 'done', started_at: new Date(sc).toISOString(),
      finished_at: new Date(sc + 3_000).toISOString(), counts: i === 11 ? { events: 214, showings: 96, leads: 31, agents: 2, units: 88, moved: 0, cancelled: 0 }
        : { events: r.int(0, 6), showings: r.int(0, 3), leads: r.int(0, 1), agents: 0, units: r.int(0, 3), moved: r.int(0, 1), cancelled: r.int(0, 1) }, error: null });
  }
  return {
    leasing_showings: await insertAll(db, 'leasing_showings', showings),
    leasing_calls: await insertAll(db, 'leasing_calls', calls),
    leasing_lead_rm: await insertAll(db, 'leasing_lead_rm', rm),
    leasing_job_runs: await insertAll(db, 'leasing_job_runs', jobs),
    'leasing_events (calls)': await insertAll(db, 'leasing_events', events, 1000),
  };
}

/** Every unit of the seed's Rent Manager properties, as the Rent Manager read would leave them. */
async function seedUnits() {
  const [{ data: props, error: pe }, { data: blds, error: be }] = await Promise.all([
    db.from('properties').select('id, name, parent_property_id, rm_location_id, rm_property_id, unit_count, street, city, state, zip, active'),
    db.from('buildings').select('id, property_id, name, unit_count, active'),
  ]);
  if (pe || be) throw new Error((pe ?? be)!.message);
  const portal = (props ?? []).filter((p: any) => p.active !== false);
  const buildings = (blds ?? []).filter((b: any) => b.active !== false);
  const dayOff = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const family = (topId: string) => {
    const ids = new Set([topId]);
    for (let grew = true; grew;) { grew = false; for (const p of portal) if (p.parent_property_id && ids.has(p.parent_property_id) && !ids.has(p.id)) { ids.add(p.id); grew = true; } }
    return ids;
  };
  // Type names in the styles Rent Manager's locations use, with the fields as often blank or wrong as on
  // live data; the reader's rules (readUnitType) turn each into a kind and a size.
  const TYPES = [
    { t: '1/1', c: '1 Bedroom 1 Bath', beds: 1, baths: 1, sqft: [600, 780], rent: [1150, 1450] },
    { t: '1Bed/ 1 bath', c: null, beds: 0, baths: 0, sqft: [600, 780], rent: [1150, 1450] },
    { t: '2/1', c: '2 Bedrooms 1 Bathroom Heat and hot water included', beds: 2, baths: 1, sqft: [820, 1000], rent: [1400, 1750] },
    { t: '2Bd/1BR', c: null, beds: 0, baths: 0, sqft: [820, 1000], rent: [1400, 1750] },
    { t: '2/1.5', c: null, beds: 2, baths: 1.5, sqft: [950, 1150], rent: [1550, 1900] },
    { t: '3/1.5', c: '3 Bedrooms 1 and a half Bath', beds: 3, baths: 0, sqft: [1100, 1350], rent: [1750, 2200] },
    { t: '1br w den', c: '1 bedroom 1 bathroom with den', beds: 0, baths: 0, sqft: [700, 850], rent: [1300, 1550] },
    { t: 'Studio', c: 'Studio', beds: 0, baths: 0, sqft: [380, 520], rent: [950, 1150] },
    { t: '1/1 CF', c: '1 Bedroom 1 Bathroom Cold Flat', beds: 1, baths: 1, sqft: [600, 760], rent: [1050, 1300] },
    { t: 'Store', c: 'Store', beds: 0, baths: 0, sqft: [700, 1800], rent: [1500, 3200] },
    { t: 'Garage', c: null, beds: 0, baths: 0, sqft: [0, 0], rent: [100, 175] },
  ];
  const OFF = ['Down', 'Unrentable/Undeveloped', 'Construction', 'Maintenance or Storage', 'Inactive'];
  const units: any[] = [];
  const facts: any[] = [];
  const chosen: string[] = [];
  // Invented brokers outside Nova; none is tied to a sign-in, so the page shows them to staff only.
  const BROKERS = [['Quinn Abernathy', 'Harbor Line Realty'], ['Rosa Delacroix', 'Elm Street Homes'], ['Theo Whitcombe', null],
    ['Imani Okafor', 'Capitol Rentals Group'], ['Lars Pemberton', 'Old Mill Realty']].map(([name, firm], i) => ({
    id: sid(T.broker, i + 1), user_id: null, name, firm, email: at(name!.split(' ')[0].toLowerCase(), 'example.com'),
    phone: `860555${String(110 + i).padStart(4, '0')}`, active: i !== 4 }));
  const locations = new Set<number>();
  let n = 0;
  for (const top of portal.filter((p: any) => !p.parent_property_id && p.rm_location_id && p.rm_property_id && (p.unit_count ?? 0) > 0)) {
    const fam = family(top.id);
    // Each building with a street gets its share of the units; the rest are on the property's own address.
    const streets = buildings.filter((b: any) => fam.has(b.property_id) && /^\d/.test(b.name));
    const total = Math.max(top.unit_count, streets.reduce((a: number, b: any) => a + (b.unit_count ?? 0), 0));
    for (let i = 0; i < total; i++) {
      const b = streets.length ? streets[i % streets.length] : null;
      const floor = 1 + (i % 4);
      const label = `${floor}${String.fromCharCode(65 + Math.floor(i / 4) % 8)}`;
      const name = b ? `${b.name.split(' ')[0]}-${label}` : `${top.rm_property_id}-${label}`;
      // One unit in sixty has a typo in its address, as Rent Manager's do; the unit name still places it.
      const streetName = b ? (i % 60 === 7 ? b.name.replace(/(\w)(\w)(\w*)$/, '$2$1$3') : b.name) : (top.street ?? top.name);
      const street = `${streetName} Unit ${label}`;
      const place = placeUnit({ location_id: top.rm_location_id, rm_property_id: top.rm_property_id, name, street }, portal, buildings);
      if (!place) continue;
      const ty = r.weighted([[TYPES[0], 3], [TYPES[1], 2], [TYPES[2], 4], [TYPES[3], 2], [TYPES[4], 2], [TYPES[5], 2], [TYPES[6], 1], [TYPES[7], 1],
        [TYPES[8], 1], [TYPES[9], floor === 1 ? 1 : 0], [TYPES[10], floor === 1 ? 0.5 : 0]] as any) as (typeof TYPES)[number];
      const shape = readUnitType({ name: ty.t, comment: ty.c, beds: ty.beds, baths: ty.baths }, { name, beds: ty.beds, baths: ty.baths });
      // Someone on notice still lives there, so the units read keeps them occupied (owner, Dec 29 2026); a few
      // reserved ones so the Reserved tab has a page's worth.
      const status = r.weighted([['occupied', 185], ['vacant', 10], ['reserved', 4], ['off', 1.5]] as const);
      // One vacant unit in five is in Make Ready; every off-market one has its Rent Manager reason.
      const rmStatus = status === 'off' ? r.pick(OFF) : status === 'vacant' && r.chance(0.2) ? 'Make Ready' : null;
      const id = sid(T.unit, ++n);
      locations.add(top.rm_location_id);
      units.push({
        id, rm_location_id: top.rm_location_id, rm_unit_id: 50000 + n, rm_property_id: top.rm_property_id, property_id: place.property_id,
        building_id: place.building_id, placed_by: place.how, name, street, unit_type: ty.t, unit_type_note: ty.c, rm_unit_type_id: 900 + TYPES.indexOf(ty),
        kind: shape.kind, bedrooms: shape.bedrooms, bathrooms: shape.bathrooms, den: shape.den, heat_included: shape.heat,
        sqft: ty.sqft[1] && r.chance(0.85) ? Math.round(r.int(ty.sqft[0], ty.sqft[1]) / 5) * 5 : null,
        rm_status: rmStatus, rm_status_note: rmStatus && r.chance(0.4) ? r.pick(['Water damage from the unit above', 'Kitchen being redone', 'Used as the site office']) : null,
        rm_status_until: rmStatus === 'Make Ready' ? dayOff(r.int(2, 14)) : null,
        // One in forty has no asking rent set in Rent Manager.
        rent_cents: r.chance(0.025) ? null : Math.round(r.int(ty.rent[0], ty.rent[1]) / 5) * 500,
        // A held unit carries the Rent Manager prospect's name it is reserved for (an invented one here).
        rm_prospect_id: status === 'reserved' ? 70000 + n : null, held_for: status === 'reserved' ? personName(r) : null,
        // Its move-in from the prospect's reservation: most ahead, one in six already past, one in ten not set yet.
        reserved_move_in: status === 'reserved' && !r.chance(0.1) ? dayOff(r.chance(0.16) ? -r.int(1, 6) : r.int(2, 45)) : null,
        status, status_since: status === 'reserved' ? dayOff(-r.int(2, 20)) : status === 'off' ? dayOff(-r.int(100, 900))
          : status === 'occupied' ? dayOff(-r.int(30, 3000)) : null,
        notice_date: null, move_out_date: null,
        last_move_out: status === 'vacant' ? (r.chance(0.9) ? dayOff(-r.int(0, 120)) : null) : null,
        city: top.city ?? null, state: top.state ?? 'CT', zip: top.zip ?? null,
        seen_at: new Date().toISOString(), gone_at: null,
      });
      if ((status === 'vacant' && r.chance(0.6)) || (status === 'reserved' && r.chance(0.7))) {
        const parking = r.chance(0.7) ? r.chance(0.6) : null;
        const held = status === 'vacant' && r.chance(0.08);
        // Who it is listed for: two in five open units go to every outside broker, one in five to chosen ones;
        // brokers may offer the specials on half of them. A reserved unit keeps its team note.
        const share = status !== 'vacant' || held ? 'none' : r.weighted([['all', 2], ['some', 1], ['none', 2]] as const);
        if (share === 'some') chosen.push(id);
        facts.push({ id, floor, elevator: total > 30 ? r.chance(0.6) : false, step_free: floor === 1 && r.chance(0.5),
          ...(held ? { offer: false, held_reason: r.pick(['Kept for a transfer from another building', 'The owner’s family is moving in', null]) } : { offer: true, held_reason: null }),
          broker_share: share, broker_specials: share !== 'none' && r.chance(0.5),
          listed_from: share !== 'none' ? r.pick(['units', 'make_ready', 'move_outs']) : null,
          reserved_note: status === 'reserved' && r.chance(0.6) ? r.pick(['Deposit paid; lease signing on the 3rd.', 'Waiting on the co-signer’s papers.',
            'Wants the bedroom repainted before moving in.', 'Asked to move in a week early if the unit is ready.', 'Transferring from another Nova unit.']) : null,
          note: r.chance(0.5) ? r.pick(['Laundry in the basement.', 'New floors and paint this fall.',
            'Faces the courtyard; quiet.', 'Kept for a transfer from another building until the 15th.']) : null,
          parking_included: parking, parking_type: parking ? r.pick(['Off-street lot', 'Driveway', 'Garage', 'Carport', null]) : null });
      }
    }
  }
  // Where each building is, as the units read keeps it: one place per building street (and each property's own
  // address), placed around its city's middle; one the geocoder couldn't find, one placed by hand, a few named.
  const CENTRES: Record<string, [number, number]> = { Hartford: [41.7637, -72.6851], 'New Britain': [41.6612, -72.7795], 'West Hartford': [41.7621, -72.742],
    Wethersfield: [41.7142, -72.6526], 'East Hartford': [41.7823, -72.6120], Bristol: [41.6718, -72.9493], Meriden: [41.5382, -72.8070],
    Middletown: [41.5623, -72.6506], Manchester: [41.7759, -72.5215], Bloomfield: [41.8265, -72.7301] };
  const HOODS = ['North Side', 'Riverside', 'Upper Hill', 'Old Mill', 'Park Edge', 'Centre'];
  const places = new Map<string, any>();
  let pn = 0;
  const placeFor = (top: any, street: string | null, isProperty: boolean) => {
    if (!street) return null;
    const key = placeKey(top.rm_location_id, street, top.city, top.zip);
    if (!places.has(key)) {
      pn++;
      const c = CENTRES[top.city] ?? CENTRES.Hartford;
      const lost = pn === 5, byHand = pn === 9;
      places.set(key, { id: sid(T.place, pn), rm_location_id: top.rm_location_id, rm_property_id: top.rm_property_id, property_id: top.id, place_key: key,
        is_property: isProperty, street, city: top.city ?? null, state: top.state ?? 'CT', zip: top.zip ?? null,
        lat: lost ? null : Math.round((c[0] + r.int(-180, 180) / 10_000) * 1e6) / 1e6, lng: lost ? null : Math.round((c[1] + r.int(-220, 220) / 10_000) * 1e6) / 1e6,
        located_by: lost ? null : byHand ? 'person' : 'census', located_at: lost ? null : new Date().toISOString(),
        locate_error: lost ? 'The geocoder found no match for this address.' : null, locate_tries: lost ? 3 : 1,
        neighbourhood: r.chance(0.5) ? r.pick(HOODS) : null, seen_at: new Date().toISOString() });
    }
    return places.get(key).id as string;
  };
  for (const top of portal.filter((p: any) => !p.parent_property_id && p.rm_location_id && p.rm_property_id && (p.unit_count ?? 0) > 0)) placeFor(top, top.street, true);
  const topOf = new Map(portal.filter((p: any) => !p.parent_property_id).map((p: any) => [`${p.rm_location_id}|${p.rm_property_id}`, p]));
  for (const u of units) {
    const top = topOf.get(`${u.rm_location_id}|${u.rm_property_id}`);
    u.place_id = top ? placeFor(top, buildingStreet(u.street), false) : null;
  }
  // Two weeks of reads, one a day at the morning slot; one failed.
  const reads = Array.from({ length: 14 }, (_, i) => {
    const st = Date.now() - i * 86_400_000 - 40 * 60_000;
    const failed = i === 4;
    return { id: sid(T.unitRead, i + 1), trigger: i === 1 ? 'person' : 'schedule', status: failed ? 'failed' : 'done',
      started_at: new Date(st).toISOString(), finished_at: new Date(st + 21_000).toISOString(),
      counts: failed ? null : { locations: 1, units: units.length, vacant: units.filter((u) => u.status === 'vacant').length,
        reserved: units.filter((u) => u.status === 'reserved').length, gone: 0, unplaced: 0, byName: 0, problems: [] },
      error: failed ? 'Rent Manager has no free session for this user right now; try again in a few minutes.' : null };
  });
  // Each location's unit types, as the units read keeps them; the team has set one by hand.
  let tn = 0;
  const types = [...locations].flatMap((loc) => TYPES.map((ty, i) => {
    const read = readTypeAlone({ name: ty.t, comment: ty.c, beds: ty.beds, baths: ty.baths });
    const team = ty.t === 'Studio';
    return { id: sid(T.utype, ++tn), rm_location_id: loc, rm_unit_type_id: 900 + i, name: ty.t, comment: ty.c, rm_bedrooms: ty.beds, rm_bathrooms: ty.baths,
      read_kind: read.kind, read_bedrooms: read.bedrooms, read_bathrooms: read.bathrooms, read_den: read.den,
      team_kind: team ? 'residential' : null, team_bedrooms: team ? 0 : null, team_bathrooms: team ? 1 : null, team_den: team ? false : null,
      team_units_own: false, set_at: team ? new Date(Date.now() - 6 * 86_400_000).toISOString() : null, seen_at: new Date().toISOString() };
  }));
  // First-month offers: $99 on every unit of one property this month and next, and one unit of another at $499, ended last week
  // so the list shows an offer that is over.
  const open = units.filter((u) => u.status === 'vacant');
  const firstProp = open[0]?.property_id, other = open.find((u) => u.property_id !== firstProp);
  const offers = [
    ...(firstProp ? [{ id: sid(T.offer, 1), property_id: firstProp, unit_id: null, first_month_cents: 9900, starts_on: dayOff(-10), ends_on: dayOff(50), note: 'Winter special' }] : []),
    ...(other ? [{ id: sid(T.offer, 2), property_id: other.property_id, unit_id: other.id, first_month_cents: 49900, starts_on: null, ends_on: dayOff(-7), note: null }] : []),
    // No prorated rent on every property with an open unit, as a month-end promotion is set (Dec 16 2026): moving in from
    // twelve days on, until two weeks from now.
    // One special on all of them (one line on the page), as the portal saves it.
    ...[...new Set(open.map((u) => u.property_id))].map((pid, i) => ({ id: sid(T.offer, 10 + i), special_id: sid(T.offer, 9), property_id: pid, unit_id: null, kind: 'no_proration',
      first_month_cents: null, move_in_from: dayOff(12), starts_on: null, ends_on: dayOff(15), note: null })),
  ];
  return {
    leasing_unit_types: await insertAll(db, 'leasing_unit_types', types),
    leasing_places: await insertAll(db, 'leasing_places', [...places.values()]),
    leasing_units: await insertAll(db, 'leasing_units', units),
    leasing_offers: await insertAll(db, 'leasing_offers', offers),
    leasing_unit_facts: await insertAll(db, 'leasing_unit_facts', facts),
    // Five outside brokers (one switched off), and the chosen ones on each unit shared with some brokers only.
    leasing_brokers: await insertAll(db, 'leasing_brokers', BROKERS),
    leasing_unit_brokers: await insertAll(db, 'leasing_unit_brokers', chosen.flatMap((unitId, i) =>
      [BROKERS[i % 4], ...(i % 3 === 0 ? [BROKERS[(i + 1) % 4]] : [])].map((b, j) => ({ id: sid(T.unitBroker, i * 4 + j + 1), unit_id: unitId, broker_id: b.id })))),
    // Specials for some brokers only (owner, Dec 30 2026): on every third unit shared with chosen brokers whose
    // specials aren't for all of them, the first chosen broker may offer them.
    leasing_unit_broker_specials: await insertAll(db, 'leasing_unit_broker_specials', chosen.flatMap((unitId, i) => {
      const f = facts.find((x) => x.id === unitId);
      return i % 3 === 0 && f && !f.broker_specials ? [{ id: sid(T.unitDeal, i + 1), unit_id: unitId, broker_id: BROKERS[i % 4].id }] : [];
    })),
    leasing_unit_reads: await insertAll(db, 'leasing_unit_reads', reads),
  };
}

/**
 * Automatic replies on the newest leads with an email (owner, Dec 10 2026), in each state a person meets:
 * one ready to send, one held for a person (a question only a person can answer), one sent by a person and
 * one set aside. Invented words in the team's voice; the facts are the shape the drafting keeps.
 */
async function seedReplies(leads: any[], now: number) {
  const { data: open } = await db.from('leasing_units').select('id, name, bedrooms, bathrooms, rent_cents, status, move_out_date, place:leasing_places(street, city, neighbourhood), facts:leasing_unit_facts(offer)')
    .gte('id', sid(T.unit, 0)).lte('id', sid(T.unit, 999_999_999_999)).in('status', ['vacant', 'notice']).limit(40);
  const offered = (open ?? []).filter((u: any) => (Array.isArray(u.facts) ? u.facts[0] : u.facts)?.offer);
  const fact = (u: any, where: string, miles: number | null) => ({ id: u.id, name: u.name, bedrooms: u.bedrooms === null ? null : Number(u.bedrooms), bathrooms: u.bathrooms === null ? null : Number(u.bathrooms),
    rent_cents: u.rent_cents, first_month_cents: null, street: u.place?.street ?? null, city: u.place?.city ?? null, neighbourhood: u.place?.neighbourhood ?? null,
    available: u.status === 'vacant' ? 'available now' : 'available from January 1', miles, where });
  const money = (c: number | null) => (c === null ? 'the listed rent' : `$${(c / 100).toLocaleString('en-US')}`);
  const recent = leads.filter((l) => l.email && Date.parse(l.received_at) > now - 3 * 86_400_000).sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
  const day = (n: number) => new Date(now + n * 86_400_000);
  // The agents show on weekdays only, as the team does: the next three weekdays after today.
  const weekdays: number[] = [];
  for (let n = 1; weekdays.length < 3; n++) if (![0, 6].includes(day(n).getUTCDay())) weekdays.push(n);
  const slot = (n: number, h: number) => { const d = day(n); d.setUTCHours(h + 5, 0, 0, 0); return d.toISOString(); };
  const words = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(/, (\d+:\d+)/, ' at $1');
  const slots = [slot(weekdays[0], 11), slot(weekdays[1], 15), slot(weekdays[2], 10)].map((s) => ({ start: s, words: words(s) }));
  const states = ['draft', 'held', 'sent', 'discarded', 'text'] as const;
  const rows: any[] = [];
  const evs: any[] = [];
  recent.slice(0, states.length).forEach((l, i) => {
    // The fifth is a text to a lead who texted (owner, Dec 14 2026: "a reply to text via text"), ready to send.
    const text = states[i] === 'text';
    const st = text ? 'draft' : states[i];
    const asked = offered[i] ?? null;
    // Others like it: the same bedrooms, as the drafting picks them.
    const alts = offered.filter((u: any) => u.id !== asked?.id && (asked === null || u.bedrooms === asked.bedrooms)).slice(0, 2);
    const first = String(l.name ?? '').split(/\s+/)[0] || 'there';
    const lines = alts.map((u: any) => `- ${u.bedrooms ?? 1} bed, ${u.bathrooms ?? 1} bath at ${u.place?.street ?? u.name}, ${u.place?.city ?? ''}: ${money(u.rent_cents)} a month, ${u.status === 'vacant' ? 'available now' : 'available from January 1'}`);
    const body = [`Hi ${first},`, '', 'Thanks for reaching out about the apartment.',
      asked ? `The ${asked.bedrooms ?? 1}-bedroom you asked about is ${asked.status === 'vacant' ? 'available now' : 'available from January 1'} at ${money(asked.rent_cents)} a month.` : 'That one has been rented, but we have others like it:',
      ...(lines.length ? ['', 'A few others you may like:', ...lines] : []), '',
      'Would one of these times work for a showing?', ...slots.map((s) => `- ${s.words}`), '', 'If none suits you, just reply with a day and time that does.',
      '', 'Reply to this email or call us with any questions.'].join('\n');
    const drafted = new Date(Date.parse(l.received_at) + 2 * 60_000).toISOString();
    const id = sid(T.reply, i + 1);
    const textBody = `Hi ${first}, thanks for texting. ${asked ? `The ${asked.bedrooms ?? 1}-bedroom is ${asked.status === 'vacant' ? 'available now' : 'available from January 1'} at ${money(asked.rent_cents)} a month.` : 'We have a few like it open now.'} Could you come by ${slots[0].words} or ${slots[1].words}?`;
    rows.push({ id, lead_id: l.id, status: st, channel: text ? 'text' : 'email', to_email: text ? null : l.email, to_phone: text ? (l.phone ?? '8605550177') : null,
      subject: text ? '' : 'Re: your apartment inquiry', body: text ? textBody : body,
      flags: st === 'held' ? ['For a person: they asked whether a co-signer can be added, which the portal doesn’t hold.'] : [],
      facts: { asked: { unit: asked ? fact(asked, 'asked', null) : null, status: asked ? (asked.status === 'vacant' ? 'available now' : 'available from January 1') : 'unknown',
        street: asked?.place?.street ?? null, city: asked?.place?.city ?? null, bedrooms: asked?.bedrooms ?? null },
        alternatives: alts.map((u: any, k: number) => fact(u, k ? 'same city' : 'nearby', k ? 2.6 : 0.4)), slots, amounts: [], agent_name: null,
        known: { every_building: { 'How to apply': 'Apply online at https://apply.example.test/nova after the showing.', 'Application fee': 'The application fee is $50 per adult.' },
          buildings: asked?.place?.street ? [{ street: asked.place.street, city: asked.place.city, facts: { Heat: 'Heat and hot water are included.' } }] : [] } },
      model: 'claude-sonnet-5', drafted_at: drafted, sent_at: st === 'sent' ? new Date(Date.parse(drafted) + 9 * 60_000).toISOString() : null,
      sent_auto: false, updated_at: drafted });
    evs.push({ id: sid(T.replyEvent, i * 2 + 1), lead_id: l.id, at: drafted, kind: 'autoreply', source: 'portal',
      detail: { title: text ? 'Text reply drafted' : st === 'held' ? 'Automatic reply drafted, held for a person' : 'Automatic reply drafted', autoreply: id, channel: text ? 'text' : 'email' } });
    if (st === 'discarded') evs.push({ id: sid(T.replyEvent, i * 2 + 2), lead_id: l.id, at: new Date(Date.parse(drafted) + 30 * 60_000).toISOString(), kind: 'autoreply', source: 'person',
      detail: { title: 'Automatic reply set aside', autoreply: id } });
  });
  const n = await insertAll(db, 'leasing_autoreplies', rows);
  await insertAll(db, 'leasing_events', evs);
  return n;
}

/**
 * What renters are told (owner, Dec 14 2026): what the inbox reading suggested about the buildings with the most
 * units and about renting in general, some confirmed, some waiting, one with the team saying two things, one set
 * aside. Invented wording, in the shape the reading keeps.
 */
async function seedKnowledge() {
  const { data: places } = await db.from('leasing_places').select('id, property_id, street').gte('id', sid(T.place, 0)).lte('id', sid(T.place, 999_999_999_999)).order('street').limit(60);
  const month = (n: number) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
  const say: Record<string, string[]> = {
    heat: ['Heat and hot water are included.', 'Heat is included; the tenant pays electricity.', 'Tenant pays heat (gas).'],
    parking: ['One off-street space per unit.', 'Street parking only.', 'Parking lot behind the building, first come first served.'],
    laundry: ['Coin laundry in the basement.', 'Washer and dryer hookups in the unit.', 'No laundry on site; a laundromat is a block away.'],
    appliances: ['Stove and refrigerator included.', 'Stove, refrigerator and dishwasher included.'],
    cooking_gas: ['Gas stove; tenant pays cooking gas.', 'Electric stove.'],
    trash: ['Trash pickup is included.'],
  };
  const rows: any[] = [];
  let n = 0;
  (places ?? []).forEach((p: any, i: number) => {
    for (const topic of Object.keys(say).slice(0, 3 + (i % 4))) {
      const opts = say[topic];
      const value = opts[(i + topic.length) % opts.length];
      const status = i % 5 === 0 ? 'confirmed' : i % 11 === 3 && topic === 'parking' ? 'dismissed' : i % 2 ? 'confirmed' : 'suggested';
      const conflict = topic === 'heat' && i % 7 === 1 ? 'In 2025 the team said the tenant pays heat.' : null;
      const count = 1 + ((i * 7 + topic.length) % 9);
      rows.push({ id: sid(T.knowledge, ++n), place_id: p.id, property_id: p.property_id, topic, suggested: value, answer: status === 'confirmed' ? value : null, status,
        said_count: count, said_first: month(20 - (i % 12)), said_last: month(i % 6), conflict,
        evidence: Array.from({ length: Math.min(count, 4) }, (_, k) => ({ month: month(k * 3 + (i % 6)), said: k === 3 && conflict ? 'Tenant pays heat.' : value })) });
    }
  });
  const general: [string, string, string][] = [
    ['application', 'Apply online at https://apply.example.test/nova after the showing; each adult applies.', 'confirmed'],
    ['application_fee', 'The application fee is $50 per adult.', 'confirmed'],
    ['security_deposit', 'The security deposit is one month’s rent.', 'suggested'],
    ['move_in_costs', 'First month’s rent and the security deposit are due before move-in.', 'suggested'],
    ['documents', 'Bring a photo ID and your last two pay stubs to the showing.', 'suggested'],
    ['showings', 'Showings are with an agent, weekdays and Saturday mornings.', 'confirmed'],
    ['office_hours', 'The leasing office is open weekdays 9 to 5.', 'suggested'],
    ['lease_length', 'Leases are for 12 months.', 'confirmed'],
  ];
  general.forEach(([topic, value, status], k) => rows.push({ id: sid(T.knowledge, ++n), place_id: null, property_id: null, topic, suggested: value,
    answer: status === 'confirmed' ? value : null, status, said_count: 40 - k * 4, said_first: month(23), said_last: month(k % 2),
    conflict: topic === 'security_deposit' ? 'Some older emails said one and a half month’s rent.' : null,
    evidence: [0, 2, 5].map((m) => ({ month: month(m), said: value })) }));
  return insertAll(db, 'leasing_knowledge', rows);
}

/**
 * A reading of 24 months of the inbox, partway through (owner, Dec 10 2026): what the setup card shows, with the
 * conversations it has counted so far, in the shape the reading keeps (counts and categories, nobody's words).
 */
async function seedReading(now: number) {
  const months = Array.from({ length: 24 }, (_, i) => { const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 23 + i); return d.toISOString().slice(0, 10); });
  const id = sid(T.reading, 1);
  const TOPIC = ['availability', 'price', 'showing', 'application', 'size', 'location', 'utilities', 'pets', 'voucher', 'income'];
  const threads: any[] = [];
  for (let m = 0; m < 9; m++) for (let k = 0; k < 40; k++) {
    const prospect = r.chance(0.55);
    const first = new Date(Date.parse(`${months[m]}T12:00:00Z`) + r.int(0, 27) * 86_400_000 + r.int(0, 23) * 3_600_000);
    threads.push({ id: sid(T.readThread, threads.length + 1), reading_id: id, thread_hash: (sid(T.readThread, threads.length + 1).replace(/-/g, '') + '0'.repeat(32)).slice(0, 64),
      month: months[m], prospect, zillow: prospect && r.chance(0.6), messages: r.int(1, 7), inbound: r.int(1, 3), outbound: r.int(0, 3), first_in_at: first.toISOString(),
      first_reply_minutes: r.chance(0.8) ? r.int(5, 2400) : null, after_hours: r.chance(0.6),
      facts: prospect ? { prospect: true, channel_hint: r.pick(['zillow', 'website', 'direct_email']), topics: [r.pick(TOPIC), r.pick(TOPIC)], team_answered: r.chance(0.8),
        tone: ['warm', 'brief'], greeting: 'first_name', sign_off: 'agent_name', unit_gone: r.chance(0.3), offered_instead: r.pick(['none', 'same_building', 'nearby']),
        showing: r.pick(['offered_times', 'asked_for_their_times', 'none']), application: r.pick(['none', 'link_sent']), requirements: [], spanish: r.chance(0.05),
        outcome: r.pick(['booked_showing', 'no_reply_from_renter', 'unknown']), lesson: '', paraphrase_renter: 'Is the two-bedroom still open, and can I see it this week?',
        paraphrase_team: 'Hi Casey, it is! Would Thursday at 11 or Friday at 3 work for a showing?' } : null });
  }
  const run = { id, mailbox: at('leasing', 'example.com'), from_month: months[0], to_month: months[23], cursor: { month: months[9], page: null }, status: 'running',
    counts: { months: 9, threads: threads.length, prospects: threads.filter((t) => t.prospect).length, read: threads.filter((t) => t.prospect).length + 31 },
    started_at: new Date(now - 6 * 3_600_000).toISOString(), updated_at: new Date(now - 4 * 60_000).toISOString() };
  return {
    leasing_research_runs: await insertAll(db, 'leasing_research_runs', [run]),
    leasing_research_threads: await insertAll(db, 'leasing_research_threads', threads),
  };
}

if (removing) report('Leasing seed removed', await remove());
else { await remove(); report('Leasing seed added', await seed()); }
