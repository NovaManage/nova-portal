/** @type {import('next').NextConfig} */
// The Supabase URL and publishable key are safe in the bundle by design — they
// ship to the browser either way. Row level security is what protects the data,
// not secrecy of this key. Inlining them keeps the deploy self-contained.
//
// A value set in the environment wins, so CI and local checks can build against
// the Supabase TEST project (.github/workflows/design.yml) and never sign a CI
// login in to the live portal. Without one, the live project below is used, as
// Vercel's production build always has.
const LIVE_SUPABASE_URL = 'https://yxdyedbtbedeewjqigwb.supabase.co';
const LIVE_SUPABASE_KEY = 'sb_publishable_6R06m76mnObzvHOgCbWc_w_tyznky23';
// Both or neither: a test URL with the live key (or the other way round) would build a portal
// that half talks to each project, so the environment is used only when it names both. With one
// alone the build keeps the live pair, as it always has, and says so.
const FROM_ENV = !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!FROM_ENV && (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
  console.warn('next.config.js: only one of NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY is set, so the live project is used.');
}

module.exports = {
  reactStrictMode: true,
  // The iPhone photo converter (lib/heic) carries its decoder as WebAssembly: loaded from
  // node_modules as it ships, not rebundled.
  serverExternalPackages: ['heic-convert'],
  // A scanned list sent to a server action (the commission agent's, lib/payroll-commission-agent-read) is over
  // Next's 1 MB; Vercel refuses a body over 4.5 MB whatever is said here.
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  // Sent with every response. Nothing here loads the portal inside another site.
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
  env: {
    NEXT_PUBLIC_SUPABASE_URL: FROM_ENV ? process.env.NEXT_PUBLIC_SUPABASE_URL : LIVE_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: FROM_ENV ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY : LIVE_SUPABASE_KEY,
  },
};
