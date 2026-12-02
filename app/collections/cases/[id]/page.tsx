import { Page } from '@/components/ui';
import { caseScreen } from './caseScreen';

export const dynamic = 'force-dynamic';

/** A case at the NTQ: the record beside the register of every open case. */
export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Page template="beside">{await caseScreen(id, 'ntq')}</Page>;
}
