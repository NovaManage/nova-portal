import { Suspense } from 'react';
import CompleteAuth, { SigningIn } from './CompleteAuth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Opening your link\u00a0· Nova', robots: { index: false, follow: false } };

export default function AuthComplete() {
  // The handover reads the address in the browser, so the server sends the same
  // "Signing you in…" door rather than a blank page until it runs.
  return (
    <Suspense fallback={<SigningIn />}>
      <CompleteAuth />
    </Suspense>
  );
}
