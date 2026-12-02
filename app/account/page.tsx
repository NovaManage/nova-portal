import { supabaseServer } from '@/lib/supabase/server';
import { IDLE_MINUTES } from '@/lib/idle';
import { Page, PageHead } from '@/components/ui';
import AccountForms from './AccountForms';

export const dynamic = 'force-dynamic';

export default async function Account() {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: profile } = await sb.from('profiles')
    .select('full_name, email, created_at, last_sign_in_at')
    .eq('id', user?.id ?? '').maybeSingle();

  return (
    <Page template="form">
      <PageHead title="My account" lede="Your name, your password, and how signing in works." />
      <AccountForms profile={profile} idleMinutes={IDLE_MINUTES} />
    </Page>
  );
}
