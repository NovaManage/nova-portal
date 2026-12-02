import ResetHandoff from './ResetHandoff';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reset your password\u00a0· Nova', robots: { index: false, follow: false } };

/**
 * The page a reset email actually points at.
 *
 * Nothing happens on load — the real recovery link is only followed when
 * someone presses the button, so a mail scanner fetching this URL cannot burn
 * the single-use token.
 */
export default async function ResetToken({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ResetHandoff token={token} />;
}
