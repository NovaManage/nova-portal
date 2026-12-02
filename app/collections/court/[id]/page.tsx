import { Page } from '@/components/ui';
import { caseScreen } from '../../cases/[id]/caseScreen';

export const dynamic = 'force-dynamic';

/** A case with the attorney: the same case page, under Court. */
export default async function CourtCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Page template="beside">{await caseScreen(id, 'court')}</Page>;
}
