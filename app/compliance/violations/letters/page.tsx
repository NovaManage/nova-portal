import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadCases, loadInbox } from '@/lib/compliance-violations-data';
import { todayNY } from '@/lib/dates';
import LettersView from './LettersView';

export const dynamic = 'force-dynamic';

/**
 * Letters to check: upload scanned letters (several at once), the portal reads each with AI, and a person
 * checks what it found and files it, as a new case or onto the case it follows. ?case=<id> comes from a
 * case's "Add a letter": what is uploaded then is offered for that case.
 */
export default async function ViolationLetters({ searchParams }: { searchParams: Promise<{ case?: string }> }) {
  const [q, sb] = await Promise.all([searchParams, supabaseServer()]);
  if (await refusal(sb, 'compliance.violations.cases', 'edit')) notFound();
  const caseId = typeof q.case === 'string' && /^[0-9a-f-]{36}$/i.test(q.case) ? q.case : null;
  const [inbox, p, forCase] = await Promise.all([
    loadInbox(sb), myPermissions(), caseId ? loadCases(sb, todayNY(), { ids: [caseId] }) : Promise.resolve([]),
  ]);
  return <LettersView inbox={inbox} canRead={holds(p, 'compliance.read_letters', 'allow')}
    forCase={forCase[0] ? { id: forCase[0].id, kind: forCase[0].kind, place: forCase[0].place, title: forCase[0].title } : null} />;
}
