import { supabaseServer } from '@/lib/supabase/server';
import JoinForm from './JoinForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Set up your account\u00a0· Nova', robots: { index: false, follow: false } };

export default async function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const sb = await supabaseServer();

  const { data } = await sb.rpc('invite_for_token', { t: token });
  const invite = Array.isArray(data) ? data[0] : null;

  return <JoinForm token={token} invite={invite ?? null} />;
}
