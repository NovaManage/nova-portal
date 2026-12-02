import { createClient } from '@supabase/supabase-js';

/**
 * Service-role client. Used for exactly one thing: asking Supabase for a
 * recovery link WITHOUT asking Supabase to email it.
 *
 * generateLink returns the link and sends nothing, which is what lets the app
 * post it from Nova's own address instead of Supabase's shared mailer. The key
 * bypasses row level security, so it never leaves the server and is never
 * imported by a client component.
 */
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export const adminConfigured = () => Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
