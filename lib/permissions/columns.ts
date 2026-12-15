/**
 * Every column of each table that holds a hidden part (owner, Nov 2026; security review H2), and the
 * part it belongs to. A column a part holds inside another part's table is hidden from everyone
 * without that part, on every page and in the database (private.hidden_columns, the <table>_seen
 * views). Every other column belongs to the table's owner and shows with it.
 *
 * A new column on one of these tables must be added here with its part, so a new money or contact
 * column is never shown by default: npm run check:permissions fails on any column of these tables
 * that a migration adds and this list doesn't name, and the database job in CI compares this list
 * with the test project's real columns (scripts/check-permissions.mts --columns). A column given to
 * a part other than the owner must also be in private.hidden_columns (a dated migration).
 */
/** The owner's columns, listed by name. */
function owned(part: string, cols: string[]): Record<string, string> {
  return Object.fromEntries(cols.map((c) => [c, part]));
}

export const TABLE_COLUMNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  claims: {
    ...owned('insurance.claims.details', ['id', 'policy_id', 'property_id', 'carrier_id', 'claim_number', 'date_of_loss', 'reported_date', 'status', 'description', 'cause', 'adjuster_name', 'closed_date', 'outcome', 'created_at', 'created_by', 'updated_at', 'updated_by']),
    reserve_amount: 'insurance.claims.amounts',
    paid_amount: 'insurance.claims.amounts',
    deductible: 'insurance.claims.amounts',
    adjuster_email: 'insurance.claims.adjuster',
    adjuster_phone: 'insurance.claims.adjuster',
  },
  collections_cases: {
    ...owned('collections.cases.details', ['id', 'status', 'location_id', 'location_name', 'tenant_id', 'tenant_display_id', 'name', 'property_short', 'property_name', 'property_id', 'rm_unit_id', 'unit', 'manager_name', 'review_id', 'previous_case_id', 'approved_on', 'issued_on', 'rm_eviction_id', 'signed_on', 'sent_marshal_on', 'served_on', 'quit_on', 'quit_overridden', 'hold_until', 'prequit_sent_on', 'audit', 'audit_at', 'audit_ok', 'checks', 'sent_attorney_on', 'docket_no', 'court', 'stip', 'invalid_on', 'invalid_reason', 'reinstatement_sent_on', 'outcome', 'closed_on', 'refreshed_at', 'created_by', 'created_at', 'updated_at', 'dnq_override', 'signed_ntq', 'rm_sync', 'calls_synced_at', 'letters', 'imported_from', 'is_test', 'test_days', 'intake']),
    balance_at_ntq: 'collections.cases.balances',
    owed_now: 'collections.cases.balances',
    rent: 'collections.cases.balances',
    auto: 'collections.cases.balances',
  },
  policies: {
    ...owned('insurance.policies.details', ['id', 'policy_number', 'carrier_id', 'brokerage_id', 'broker_contact_id', 'policy_type_id', 'effective_date', 'expiration_date', 'pay_type', 'status', 'cancellation_date', 'cancellation_basis', 'refund_received_date', 'notes', 'created_at', 'created_by', 'updated_at', 'updated_by', 'is_draft', 'source_row', 'record_only']),
    total_premium: 'insurance.policies.money',
    taxes_and_fees: 'insurance.policies.money',
    expected_refund: 'insurance.policies.money',
    actual_refund_amount: 'insurance.policies.money',
  },
  policy_allocations: {
    ...owned('insurance.policies.details', ['id', 'policy_id', 'entity_id', 'property_id', 'created_at', 'effective_date', 'ended_date', 'endorsement_note']),
    premium: 'insurance.policies.money',
  },
  renewal_cycles: {
    ...owned('insurance.renewals.work', ['id', 'policy_id', 'expiration_date', 'stage', 'decision_note', 'chosen_quote_id', 'opened_at', 'closed_at', 'created_by', 'cancelled_reason']),
    incumbent_premium: 'insurance.policies.money',
  },
};
