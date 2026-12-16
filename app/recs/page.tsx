import { supabaseServer } from '@/lib/supabase/server';
import RecsView from './RecsView';
import { Page } from '@/components/ui';
import { insurancePropertyChoices } from '@/lib/insurance-properties';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export const dynamic = 'force-dynamic';

export default async function Recs() {
  const sb = await supabaseServer();

  const [recs, foundation, carriers, policies, docs, letters, brokerages, contacts,
         events, submissions, settings] = await Promise.all([
    sb.from('recommendations')
      .select(`*, properties(name), carriers(name),
               policies:policies_seen(id, policy_number, policy_types(code), carriers(name)),
               recommendation_documents(id, file_name, storage_path, kind, active)`)
      .order('rec_number', { nullsFirst: false }),
    loadPropertyFoundation(sb, { tree: true }),
    sb.from('carriers').select('id, name').eq('active', true).order('name'),
    sb.from('policies_seen')
      .select('id, policy_number, policy_types(code), carriers(name), policy_allocations:policy_allocations_seen(property_id)')
      .eq('is_draft', false)
      .not('status', 'in', '("cancelled","rewritten")')
      .order('expiration_date', { ascending: false }),
    sb.from('policy_documents').select('id, file_name, policy_id, kind')
      .eq('active', true).order('uploaded_at', { ascending: false }),
    // The letters the items arrived in, newest first.
    sb.from('rec_letters')
      /* Two columns point at policy_documents now — the letter itself and the
         signed copy — so the embed has to name which foreign key it means.
         Left ambiguous, PostgREST refuses the whole query and the page loses
         every letter. */
      .select(`*, brokerages(name), broker_contacts(name), carriers(name),
               policies:policies_seen(id, policy_number, policy_types(code)),
               policy_documents!rec_letters_document_id_fkey(file_name, storage_path),
               signed:policy_documents!rec_letters_signed_document_id_fkey(file_name, storage_path)`)
      .order('received_date', { ascending: false }),
    sb.from('brokerages').select('id, name').eq('active', true).order('name'),
    sb.from('broker_contacts').select('id, name, brokerage_id').eq('active', true)
      .order('name'),
    // The history: chases, the broker's repeat reminders, carrier questions.
    sb.from('rec_events').select('*, profiles(full_name)')
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false }),
    // What went to the broker, and which items each send covered.
    sb.from('rec_submissions')
      .select('*, rec_submission_items(recommendation_id)')
      .order('sent_on', { ascending: false }),
    sb.from('rec_settings').select('default_assignee').maybeSingle(),
  ]);

  return (
    <Page template="list">
      <RecsView
        recs={(recs.data ?? []).map((r: any) => ({
          ...r,
          documents: (r.recommendation_documents ?? []).filter((d: any) => d.active),
        }))}
        // What Insurance may cover, and every property a recommendation already names (lib/insurance-properties).
        properties={insurancePropertyChoices(foundation, (recs.data ?? []).map((r: any) => r.property_id))}
        foundation={foundation}
        carriers={carriers.data ?? []}
        policies={policies.data ?? []}
        documents={docs.data ?? []}
        letters={letters.data ?? []}
        brokerages={brokerages.data ?? []}
        contacts={contacts.data ?? []}
        events={events.data ?? []}
        submissions={(submissions.data ?? []).map((s: any) => ({
          ...s,
          recIds: (s.rec_submission_items ?? []).map((i: any) => i.recommendation_id),
        }))}
        settings={settings.data ?? null}
      />
    </Page>
  );
}
