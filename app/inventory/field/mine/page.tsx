import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { signedIn } from '@/lib/supabase/who';
import { loadItems, loadMyMoves, loadUnitsById, monthStart, unitLabel } from '@/lib/inventory-data';
import { Page, PageHead, Card, CardBody, Empty, LinkButton, Badge } from '@/components/ui';
import { t, type WordKey } from '@/lib/inventory-words';
import { dtf } from '@/lib/dates';
import { myLang, itemName } from '../lang';

export const dynamic = 'force-dynamic';

/** What the person recorded this month, newest first, so they can check it (plan 3.3). No costs. */
export default async function MinePage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.field', 'view', { part: true })) notFound();
  const me = await signedIn(sb);
  const lang = await myLang(sb, me!.id);
  const [moves, items] = await Promise.all([loadMyMoves(sb, me!.id, monthStart()), loadItems(sb, { all: true })]);
  const units = await loadUnitsById(sb, [...new Set(moves.map((m) => m.unit_id).filter(Boolean) as string[])]);
  const names = new Map(items.map((i) => [i.id, itemName(i, lang)]));
  const kinds = ['take', 'return', 'install', 'move', 'receive', 'count'];
  const shown = moves.filter((m) => kinds.includes(m.kind));
  // The day in the person's language ("Dec 9" / "9 dic"); the stored day is New York's already.
  const day = (d: string) => dtf(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));

  return (
    <Page template="form" label={t(lang, 'mine_title')}>
      <PageHead title={t(lang, 'mine_title')} actions={<LinkButton href="/inventory/field" variant="ghost">{t(lang, 'home')}</LinkButton>} />
      {shown.length === 0 ? <Empty title={t(lang, 'mine_empty')} /> : (
        <Card>
          <CardBody><ul className="n-list">
            {shown.map((m) => (
              <li key={m.id}>
                <span>
                  <strong>{t(lang, `kind_${m.kind}` as WordKey)}&nbsp;· {Math.abs(m.qty) || 1}&nbsp;· {names.get(m.item_id) ?? ''}</strong>
                  <br /><span className="n-muted">{[m.unit_id ? unitLabel(units.get(m.unit_id)) : null, day(m.day)].filter(Boolean).join('\u00a0· ')}</span>
                </span>
                {m.voided_at && <Badge tone="neutral">{t(lang, 'voided')}</Badge>}
              </li>
            ))}
          </ul></CardBody>
        </Card>
      )}
    </Page>
  );
}
