import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

// Next 16: cookies() is async, and @supabase/ssr uses getAll/setAll.
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          try {
            for (const { name, value, options } of list) store.set(name, value, options);
          } catch {
            // Called from a Server Component, where cookies are read-only.
            // Middleware refreshes the session, so this is safe to ignore.
          }
        },
      },
      global: { fetch: (u: any, i: any) => fetch(u, { ...i, cache: 'no-store' }) },
    }
  );
}
