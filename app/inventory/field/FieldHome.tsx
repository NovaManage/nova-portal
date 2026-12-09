'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, BigChoices, Alert, Button, type BigChoice } from '@/components/ui';
import { t, type Lang } from '@/lib/inventory-words';
import { setLanguage } from '@/lib/inventory-actions';
import { sendWaiting, waitingCount } from './field-client';

const box = (d: string) => <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8"><path d={d} /></svg>;

export default function FieldHome({ lang: start, countOpen }: { lang: Lang; countOpen: boolean }) {
  const router = useRouter();
  const [lang, setLang] = useState<Lang>(start);
  const [waiting, setWaiting] = useState(0);
  const [refused, setRefused] = useState<string[]>([]);
  const [busy, go] = useTransition();

  // Whatever waited on the phone goes now, and again when the signal comes back.
  useEffect(() => {
    const flush = () => { setWaiting(waitingCount()); if (waitingCount()) sendWaiting().then((r) => { setWaiting(r.left); setRefused(r.refused); }); };
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, []);

  const items: BigChoice[] = [
    { key: 'take', label: t(lang, 'took'), tone: 'main', icon: box('M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10') },
    { key: 'find', label: t(lang, 'appliance'), line: t(lang, 'appliance_line'), icon: box('M6 3h12v18H6zM6 10h12M9 6v2M9 13v3') },
    ...(countOpen ? [{ key: 'count', label: t(lang, 'count'), line: t(lang, 'count_line'), icon: box('M5 4h14v16H5zM8 9h8M8 13h8M8 17h5') }] : []),
    { key: 'mine', label: t(lang, 'mine'), icon: box('M4 6h16M4 12h16M4 18h10') },
  ];

  function switchLang() {
    const next: Lang = lang === 'en' ? 'es' : 'en';
    setLang(next);
    go(async () => { await setLanguage(next); router.refresh(); });
  }

  return (
    <Page template="form" label={t(lang, 'hello')}>
      <PageHead title={t(lang, 'hello')} actions={
        <Button variant="ghost" onClick={switchLang} busy={busy} aria-label={t(lang, 'language_label')}>{t(lang, 'language')}</Button>} />
      {waiting > 0 && <Alert tone="info" slim title={<>{t(lang, 'sent_later', { n: waiting })}</>} />}
      {refused.map((r, i) => <Alert key={i} tone="stop" title={t(lang, 'failed')}>{r}</Alert>)}
      <BigChoices label={t(lang, 'hello')} items={items} onPick={(k) => router.push(`/inventory/field/${k}`)} />
    </Page>
  );
}
