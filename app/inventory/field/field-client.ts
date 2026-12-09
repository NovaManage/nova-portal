'use client';

/**
 * What the phone pages share: putting a photo in storage, and keeping an entry on the phone when there is
 * no signal (a basement, a boiler room) to send it when the signal is back. An entry carries its own id
 * (client_id), so one sent twice, from a retry, is kept once by the database.
 */
import { supabaseBrowser } from '@/lib/supabase/client';
import { recordTake, uploadTicket, type TakeInput } from '@/lib/inventory-actions';

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

/** True when a failure was the signal, not the portal saying no. */
export const isOffline = (e: unknown) => (typeof navigator !== 'undefined' && navigator.onLine === false)
  || e instanceof TypeError || /fetch|network|load failed/i.test(String((e as any)?.message ?? e));

export async function upload(kind: 'photo' | 'sticker', photo: Blob): Promise<string> {
  const r = await uploadTicket(kind, 'photo.jpg');
  if (!r.ok) throw new Error(r.error);
  const { error } = await supabaseBrowser().storage.from('inventory-files')
    .uploadToSignedUrl(r.path, r.token, photo, { contentType: photo.type || 'image/jpeg' });
  if (error) throw new Error(error.message);
  return r.path;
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

/** Send what waits, oldest first; stops at the first one the signal still can't carry. */
export async function sendWaiting(): Promise<{ sent: number; left: number; refused: string[] }> {
  const list = read();
  let sent = 0;
  const refused: string[] = [];
  while (list.length) {
    const w = list[0];
    try {
      const photos = [...(w.input.photos ?? [])];
      if (w.photo) photos.push(await upload('photo', await (await fetch(w.photo)).blob()));
      const r = await recordTake({ ...w.input, photos });
      // The portal said no (the stock was gone by then): it is not retried forever; the person is told.
      if (!r.ok) refused.push(r.error);
      list.shift();
      sent += r.ok ? 1 : 0;
      write(list);
    } catch (e) {
      if (isOffline(e)) break;
      list.shift();
      write(list);
      refused.push(String((e as any)?.message ?? e));
    }
  }
  return { sent, left: list.length, refused };
}
