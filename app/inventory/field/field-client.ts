'use client';

/**
 * What the phone pages share: putting a photo in storage, and keeping an entry on the phone when there is
 * no signal (a basement, a boiler room) to send it when the signal is back. An entry carries its own id
 * (client_id), so one sent twice, from a retry, is kept once by the database.
 */
import { supabaseBrowser } from '@/lib/supabase/client';
import { recordTake, type TakeInput } from '@/lib/inventory-actions';

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

/** True when a failure was the signal, not the portal saying no. */
export const isOffline = (e: unknown) => (typeof navigator !== 'undefined' && navigator.onLine === false)
  || e instanceof TypeError || /fetch|network|load failed/i.test(String((e as any)?.message ?? e));

/*
 * A photo goes up the moment it is taken, while the person carries on with the next step, so Save
 * doesn't wait on it (owner, Dec 21 2026: "the picture upload ... I need it instant"). The storage
 * ticket (a signed upload address, good for two hours) is asked for when the page opens, so even the
 * first photo doesn't wait on that round trip either. Tickets come from a route, not a server action:
 * Next sends a page's actions one at a time, so a ticket asked for ahead would hold up the next Save.
 */
type Ticket = { path: string; token: string; at: number };
const tickets: Partial<Record<'photo' | 'sticker', Promise<Ticket | null>>> = {};
const FRESH_MS = 60 * 60 * 1000;   // well inside the ticket's two hours

async function askTicket(kind: 'photo' | 'sticker'): Promise<Ticket> {
  const res = await fetch('/api/inventory/upload-ticket', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }) });
  const r = await res.json().catch(() => ({}));
  if (!res.ok || !r.path || !r.token) throw new Error(r.error ?? 'The upload couldn’t start.');
  return { path: r.path, token: r.token, at: Date.now() };
}

/** Asks for a ticket ahead of the first photo. Safe to call on every page open. */
export function warmUpload(kind: 'photo' | 'sticker') {
  if (!tickets[kind]) tickets[kind] = askTicket(kind).catch(() => null);
}

/**
 * Takes the ticket asked for ahead, if it is still good, and asks for the next one at once. The ticket is
 * claimed before anything is awaited, so two uploads at once (a waiting entry going out while a new photo
 * is taken) never share one address.
 */
async function takeTicket(kind: 'photo' | 'sticker'): Promise<{ path: string; token: string }> {
  const mine = tickets[kind];
  tickets[kind] = askTicket(kind).catch(() => null);
  const ready = mine ? await mine : null;
  if (ready && Date.now() - ready.at < FRESH_MS) return ready;
  return askTicket(kind);
}

export async function upload(kind: 'photo' | 'sticker', photo: Blob): Promise<string> {
  const t = await takeTicket(kind);
  const { error } = await supabaseBrowser().storage.from('inventory-files')
    .uploadToSignedUrl(t.path, t.token, photo, { contentType: photo.type || 'image/jpeg' });
  if (error) throw new Error(error.message);
  return t.path;
}

/**
 * Starts a photo's upload now and hands back its promise, to be awaited when the entry is saved. A
 * failure is kept in the promise (not thrown here), so the save can fall back to keeping the photo on the
 * phone when there is no signal.
 */
export function startUpload(kind: 'photo' | 'sticker', photo: Blob): Promise<string> {
  const p = upload(kind, photo);
  p.catch(() => {});   // looked at when the entry is saved
  return p;
}

/* ------------------------------------------------------------ waiting on the phone */

const KEY = 'inventory-field-waiting';
type Waiting = { input: TakeInput; photo?: string | null };   // the photo as a data URL, until it can go up

const read = (): Waiting[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
const write = (w: Waiting[]) => { try { localStorage.setItem(KEY, JSON.stringify(w)); } catch { /* full: kept in memory only */ } };

export const waitingCount = () => (typeof localStorage === 'undefined' ? 0 : read().length);

const toDataUrl = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(b); });

export async function keepForLater(input: TakeInput, photo: Blob | null) {
  write([...read(), { input, photo: photo ? await toDataUrl(photo) : null }]);
}

/** Takes one entry off the list by its own id, from the list as it is now (another may have been added meanwhile). */
const drop = (clientId: string) => write(read().filter((w) => w.input.clientId !== clientId));

let running: Promise<{ sent: number; left: number; refused: string[] }> | null = null;

/**
 * Send what waits, oldest first; stops at the first one the signal still can't carry. One send at a time:
 * the home page opening again, or the signal coming back, while one runs gets that same run's answer.
 */
export function sendWaiting(): Promise<{ sent: number; left: number; refused: string[] }> {
  if (!running) running = sendAll().finally(() => { running = null; });
  return running;
}

async function sendAll(): Promise<{ sent: number; left: number; refused: string[] }> {
  let sent = 0;
  const refused: string[] = [];
  const tried = new Set<string>();
  for (;;) {
    const w = read().find((x) => !tried.has(x.input.clientId));
    if (!w) break;
    tried.add(w.input.clientId);
    try {
      const photos = [...(w.input.photos ?? [])];
      if (w.photo) photos.push(await upload('photo', await (await fetch(w.photo)).blob()));
      const r = await recordTake({ ...w.input, photos });
      // The portal said no (the stock was gone by then): it is not retried forever; the person is told.
      if (!r.ok) refused.push(r.error);
      else sent += 1;
      drop(w.input.clientId);
    } catch (e) {
      if (isOffline(e)) break;
      drop(w.input.clientId);
      refused.push(String((e as any)?.message ?? e));
    }
  }
  return { sent, left: read().length, refused };
}
