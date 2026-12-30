import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { signedIn } from '@/lib/supabase/who';
import { holds, myPermissions } from '@/lib/permissions/server';
import { homeWarning } from '@/lib/security-check';
import { BROKER_HOME, brokerOnly, openModules, reviewerOnly } from '@/lib/access';
import { homeQueue } from '@/lib/home-queue';
import { Alert, Kpi, Page, PageHead, Empty, Card } from '@/components/ui';
import HomeQueue from './HomeQueue';
import { dtf } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/** Morning, afternoon or evening in New York, which is where Nova's day is. */
function partOfDay(now: Date) {
  const h = Number(dtf('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now));
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

/**
 * Home: what needs you today across every module you can open, most urgent first, each
 * with the way to it; beside it, a few figures for the month. The queue is per person:
 * it is read with your own session and shows only what you can open.
 */
export default async function Home() {
  const sb = await supabaseServer();
  // From the session's signed token (lib/supabase/who): Home opens after every sign-in.
  const user = await signedIn(sb);
  if (!user) redirect('/login');
  const perms = await myPermissions();
  if (reviewerOnly(perms)) redirect('/review');
  if (brokerOnly(perms)) redirect(BROKER_HOME);

  const granted = openModules(perms);
  // The weekly security check's last run, for whoever manages permissions: shown until a run passes.
  const manages = holds(perms, 'admin.permissions', 'edit');
  const [{ data: profile }, { items, figures }, check] = await Promise.all([
    sb.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    homeQueue(sb, perms, granted),
    manages ? sb.rpc('security_check_status') : Promise.resolve({ data: null }),
  ]);
  const security = homeWarning(((check as any)?.data ?? [])[0] ?? null);
  const now = new Date();
  const first = String(profile?.full_name ?? '').split(/\s+/)[0];
  const date = now.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric' });
  const late = items.filter((i) => (i.late ?? -1) > 0).length;
  const month = now.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long' });

  return (
    <Page template="dashboard">
      <PageHead display title={`Good ${partOfDay(now)}${first ? `, ${first}` : ''}`}
        lede={granted.length === 0 ? <>{date}. You don’t have any modules yet. Ask whoever manages people to give you one.</>
          : items.length === 0 ? <>{date}. Nothing needs you today.</>
          : <>{date}. <strong>{items.length} {items.length === 1 ? 'thing needs' : 'things need'} you</strong>{late ? `; ${late} ${late === 1 ? 'is' : 'are'} past due.` : '.'}</>} />
      {security && (
        <Alert tone="stop" title={security.title} action={{ href: '/users/permissions', label: 'Open Permissions' }}>
          <ul className="n-m0">{security.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="n-m0">The Overseer was emailed the same. This stays until a weekly run passes.</p>
        </Alert>
      )}
      {granted.length === 0 ? (
        <Card><Empty title="No modules yet">Once someone gives you a module, its work shows up here.</Empty></Card>
      ) : (
        <div className="n-dash">
          <div><HomeQueue items={items} /></div>
          {figures.length > 0 && (
            <aside aria-labelledby="month-title" className="n-stack">
              <div className="n-section-title"><h2 id="month-title">{month} so far</h2></div>
              <div className="n-kpis">
                {figures.map((f) => <Kpi key={f.label} label={f.label} value={f.value} sub={f.sub} meter={f.meter} word={f.word} />)}
              </div>
            </aside>
          )}
        </div>
      )}
    </Page>
  );
}
