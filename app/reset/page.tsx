import { Suspense } from 'react';
import ResetForm, { ResetChecking } from './ResetForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reset your password\u00a0· Nova' };

export default function Reset() {
  return (
    <Suspense fallback={<ResetChecking />}>
      <ResetForm />
    </Suspense>
  );
}
