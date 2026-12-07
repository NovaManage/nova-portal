'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { rmConfigured, withRm } from '@/lib/rm-client';
import { identityOf, type TenantIdentity } from '@/lib/collections-identity';

/**
 * One tenant's SSN and date of birth, read fresh from Rent Manager for the attorney
 * (lib/collections-identity). Needs NTQ and legal cases and its Tenant identity part, which is off
 * unless turned on. The case is read with the person's own session, so a case they may not see
 * (another property, if they are limited to some) is simply not found; that is why `part` is set.
 *
 * Nothing here is saved, logged or put into an error: a failure says only that it was not read.
 */
export async function readTenantIdentity(caseId: string): Promise<{ ok: boolean; identity?: TenantIdentity; error?: string }> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['collections.cases', 'view'], ['collections.cases.identity', 'view']], { part: true });
  if (refused) return { ok: false, error: refused };
  if (!/^[0-9a-f-]{36}$/.test(String(caseId))) return { ok: false, error: 'Which case?' };

  const { data: c } = await sb.from('collections_cases_seen').select('id, location_id, tenant_id').eq('id', caseId).maybeSingle();
  if (!c) return { ok: false, error: 'No such case.' };
  if (!rmConfigured()) return { ok: false, error: 'This portal is not connected to Rent Manager, so there is nothing to read.' };

  const tenantId = Number(c.tenant_id);
  const loc = Number(c.location_id);
  try {
    // The tenant's contacts in the case's own location: each location is a separate database.
    const contacts = await withRm((rm) => rm.getAll('Contacts', loc, {
      fields: 'ContactID,ParentID,ParentType,IsPrimary,FirstName,LastName,DateOfBirth,FederalTaxID',
      filters: `ParentID,eq,${tenantId}`,
    }));
    return { ok: true, identity: identityOf(contacts, tenantId) };
  } catch {
    // Deliberately not the error's text: nothing that might carry a value leaves here.
    return { ok: false, error: 'Rent Manager did not answer. Try again in a minute.' };
  }
}
