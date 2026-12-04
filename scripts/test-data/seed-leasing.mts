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
 *     with two emails the reader couldn't read.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-leasing.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-leasing.mts --remove
 *
 * Run after seed-insurance.mts (it names its properties). Marker: uuids 5eed0e10… (leads), 5eed0e11…
 * (events), 5eed0e12… (listings), 5eed0e13… (agents), 5eed0e14… (inbox reads); skipped emails' ids start
 * "seed"; the settings row goes back to empty on --remove.
 */
import { LIVED_IN, client, insertAll, personName, removeChangeLog, removeWhere, removing, report, rng, sid, bySid } from './_seed-lib.mts';
import { DEFAULT_LOST_REASONS } from '@/lib/leasing-core';

const db = client();
const r = rng(5150);
const T = { lead: 0x0e10, event: 0x0e11, listing: 0x0e12, agent: 0x0e13, run: 0x0e14 } as const;
const TABLES = ['leasing_leads', 'leasing_events', 'leasing_listings', 'leasing_agents', 'leasing_agent_properties', 'leasing_settings', 'leasing_inbox_runs', 'leasing_inbox_skipped'];
const at = (box: string, domain: string) => `${box}${'@'}${domain}`;

async function remove() {
  const out: Record<string, number> = {};
  out.leasing_events = await removeWhere(db, 'leasing_events', bySid(T.event));
  out.leasing_leads = await removeWhere(db, 'leasing_leads', bySid(T.lead));
  out.leasing_agent_properties = await removeWhere(db, 'leasing_agent_properties', bySid(T.agent, 'agent_id'));
  out.leasing_agents = await removeWhere(db, 'leasing_agents', bySid(T.agent));
  out.leasing_listings = await removeWhere(db, 'leasing_listings', bySid(T.listing));
  out.leasing_inbox_runs = await removeWhere(db, 'leasing_inbox_runs', bySid(T.run));
  out.leasing_inbox_skipped = await removeWhere(db, 'leasing_inbox_skipped', (q) => q.like('gmail_id', 'seed%'));
  const { error } = await db.from('leasing_settings').update({ mailbox: null, import_label: 'Portal/Imported', first_contact_minutes: 60, follow_up_days: 2,
    lost_reasons: DEFAULT_LOST_REASONS }).eq('id', 1);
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

  // Six agents, each covering a share of the properties; one not taking leads.
  const agents = Array.from({ length: 6 }, (_, i) => {
    const name = personName(r).split(' & ')[0];
    return { id: sid(T.agent, i + 1), name, email: at(name.toLowerCase().replace(/[^a-z]+/g, '.'), 'example.com'),
      phone: `555${String(2000100 + i * 37).slice(0, 7)}`, active: i !== 5, sort: i + 1 };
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
      gmail_id: by === 'inbox' ? `seed${String(ev).padStart(10, '0')}` : null });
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
      const source = manual ? r.weighted([['phone', 5], ['walk_in', 2], ['text', 3], ['email', 2], ['referral', 1], ['other_site', 1]] as const) : 'zillow';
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
        else if (roll < 0.93) stage = ageDays > 30 ? 'moved' : 'approved';
        else stage = ageDays > 14 ? 'lost' : 'contacted';
      }
      if (stage === 'lost') lost = r.weighted(DEFAULT_LOST_REASONS.map((x, i) => [x, [6, 4, 3, 2, 2, 2, 1][i] ?? 1] as const));
      const agent = agentFor(propertyId) ?? (r.chance(0.5) ? agents[r.int(0, 4)].id : null);
      const first = answered ? t + answerMin * 60_000 : null;
      const lastAct = Math.min(now - 60_000, (first ?? t) + (stage === 'new' ? 0 : r.int(0, 6) * 86_400_000));
      // A renter who wrote again and was not answered: a few of the open, recent ones.
      const waiting = ['contacted', 'booked', 'showed'].includes(stage) && ageDays < 9 && r.chance(0.08) ? Math.min(now - 30 * 60_000, lastAct + 3 * 3600_000) : null;

      leads.push({
        id, lead_key: source === 'zillow' ? `seed:${n}` : null, source, source_detail: source === 'zillow' ? 'Zillow community listing'
          : source === 'other_site' ? 'Facebook Marketplace' : source === 'referral' ? 'A current tenant' : null,
        listing_id: listing?.id ?? null, property_id: propertyId, name, email, phone, message, about: source === 'zillow' ? r.pick(ABOUT) : null,
        conversation_url: null, stage, lost_reason: lost, agent_id: agent, received_at: new Date(t).toISOString(),
        first_contact_at: first ? new Date(first).toISOString() : null, last_activity_at: new Date(Math.max(lastAct, waiting ?? 0, t)).toISOString(),
        waiting_since: waiting ? new Date(waiting).toISOString() : null, created_at: new Date(t).toISOString(),
      });

      // Its timeline.
      if (source === 'zillow') addEvent(id, t, 'zillow', message, { title: 'Zillow inquiry', listing: listing?.name ?? null, format: 'community' }, 'inbox');
      else addEvent(id, t, source === 'phone' ? 'call' : source === 'walk_in' ? 'visit' : source === 'text' ? 'text' : source === 'email' ? 'email' : 'note', message,
        { title: 'Added by hand', source });
      if (first && source !== 'phone' && source !== 'walk_in') {
        addEvent(id, first, r.weighted([['call', 5], ['text', 3], ['answered', 3], ['email', 1]] as const), r.pick(CALL), null);
        addEvent(id, first, 'stage', null, { from: 'new', to: 'contacted' });
      }
      const path = ['contacted', 'booked', 'showed', 'applied', 'approved', 'moved'];
      const reach = path.indexOf(stage);
      for (let s = 1; s <= reach; s++) addEvent(id, Math.min(now - 60_000, (first ?? t) + s * r.int(1, 4) * 86_400_000), 'stage', null, { from: path[s - 1], to: path[s] });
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
  ];

  const out: Record<string, number> = {};
  out.leasing_listings = await insertAll(db, 'leasing_listings', listings.map(({ home, ...l }) => l));
  out.leasing_agents = await insertAll(db, 'leasing_agents', agents);
  out.leasing_agent_properties = await insertAll(db, 'leasing_agent_properties', covers.filter((c, i, a) => a.findIndex((x) => x.agent_id === c.agent_id && x.property_id === c.property_id) === i));
  out.leasing_leads = await insertAll(db, 'leasing_leads', leads);
  out.leasing_events = await insertAll(db, 'leasing_events', events, 1000);
  out.leasing_inbox_runs = await insertAll(db, 'leasing_inbox_runs', runs);
  out.leasing_inbox_skipped = await insertAll(db, 'leasing_inbox_skipped', skipped);
  const { error: e2 } = await db.from('leasing_settings').update({ mailbox: at('leasing', 'example.com') }).eq('id', 1);
  if (e2) throw new Error(e2.message);
  out.leasing_settings = 1;
  return out;
}

if (removing) report('Leasing seed removed', await remove());
else { await remove(); report('Leasing seed added', await seed()); }
