import Link from 'next/link';
import { insurancePropertyChoices } from '@/lib/insurance-properties';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge, Figures, Joined, Money, Page, PageHead, fmtDate } from '@/components/ui';
import ClaimRecord from './ClaimRecord';
import { tableReader } from '@/lib/permissions/pay-reader';
import { holds } from '@/lib/permissions/server';
import { stripClaim, stripClaimPolicy } from '@/lib/permissions/redact';
import { CLAIM_STATUS, STATUS_CHIP } from '../status';

export const dynamic = 'force-dynamic';

export default async function ClaimDetail(
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sb = await supabaseServer();
  /* A claim is readable with one's own session only with the adjuster's email and phone:
     read for anyone else who may see Claims (with the policy it is against), and stripped. */
  const reader = await tableReader(sb, 'claims');

  const { data: whole } = await reader.db.from('claims_seen')
    .select(`*, policies:policies_seen(id, policy_number, effective_date, expiration_date,
                          policy_types(code, name), carriers(name)),
                properties(name), carriers(name)`)
    .eq('id', id).maybeSingle();
  if (!whole) notFound();
  // The adjuster's email and phone go only to someone who may see them.
  const stripped: any = stripClaim(whole, reader.perms);
  const seesAmounts = holds(reader.perms, 'insurance.claims.amounts');
  /* The policy is read with the claim, through the service client for anyone without the
     adjuster's details — which no row level security on policies checks. Its terms, type and
     carrier go only to someone who may see Policies; anyone else is told only its number. */
  const seesPolicies = holds(reader.perms, 'insurance.policies', 'view');
  const claim: any = stripClaimPolicy(stripped, reader.perms);

  const [comms, docs, properties, carriers] = await Promise.all([
    sb.from('claim_communications').select('*, profiles(full_name)')
      .eq('claim_id', id).order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false }),
    sb.from('claim_documents').select('*').eq('claim_id', id).eq('active', true)
      .order('uploaded_at', { ascending: false }),
    loadPropertyFoundation(sb, { tree: true }).then((f) => ({ data: insurancePropertyChoices(f, [(claim as any).property_id].filter(Boolean)) })),
    sb.from('carriers').select('id, name').eq('active', true).order('name'),
  ]);

  const pol = (claim as any).policies;
  const carrier = (claim as any).carriers?.name ?? pol?.carriers?.name ?? null;

  const policyLink = seesPolicies
    ? <Link href={`/policies/${claim.policy_id}`}>{pol?.policy_number}</Link>
    : <span title="You don’t have access to Policies.">{pol?.policy_number ? `Policy ${pol.policy_number}` : 'A policy you don’t have access to'}</span>;

  return (
    <Page template="detail">
      <PageHead
        crumbs={[{ label: 'Claims', href: '/claims' }, ...(pol?.policy_types?.code ? [{ label: pol.policy_types.code }] : []), { label: 'Claim' }]}
        title={claim.claim_number ?? 'No claim number yet'}
        badge={<Badge tone={STATUS_CHIP[claim.status] ?? 'neutral'}>{CLAIM_STATUS[claim.status] ?? claim.status}</Badge>}
        lede={[<Joined key="w" items={[<span key="c" className="n-strong">{carrier ?? 'No carrier recorded'}</span>, policyLink, claim.cause]} />,
          (claim as any).properties?.name]}
        value={seesAmounts && claim.reserve_amount != null ? <Money value={claim.reserve_amount} /> : undefined}
        term={!seesAmounts ? undefined : claim.reserve_amount != null ? 'reserved' : 'No reserve recorded'} />
      <Figures label="Key figures" items={[
        { label: 'Date of loss', value: fmtDate(claim.date_of_loss), word: true,
          sub: claim.reported_date ? `reported ${fmtDate(claim.reported_date)}` : 'report date not recorded' },
        // Reserve, paid and deductible are Claims › Amounts (security review H2).
        ...(seesAmounts ? [
          { label: 'Reserved', value: claim.reserve_amount != null ? <Money value={claim.reserve_amount} /> : 'Not set', word: claim.reserve_amount == null },
          { label: 'Paid', value: claim.paid_amount != null ? <Money value={claim.paid_amount} /> : <Money value={0} />, sub: claim.paid_amount != null ? 'so far' : 'nothing yet' },
          { label: 'Deductible', value: claim.deductible != null ? <Money value={claim.deductible} /> : 'Not set', word: claim.deductible == null },
        ] : []),
        { label: 'Log entries', value: String((comms.data ?? []).length), sub: claim.closed_date ? `closed ${fmtDate(claim.closed_date)}` : 'calls, emails and letters' },
      ]} />
      <ClaimRecord
        claim={claim}
        comms={comms.data ?? []}
        docs={docs.data ?? []}
        properties={properties.data ?? []}
        carriers={carriers.data ?? []}
      />
    </Page>
  );
}
