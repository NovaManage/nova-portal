'use client';

/**
 * Payroll setup's standing data, one section each on the setup page (owner, Nov 23 2026: one long
 * page instead of tabs): properties and the Rent Manager listing that brings them in, codes and
 * units, maintenance and security, managers, billing (locations, accounts and invoices), rates and rules,
 * and the pay calendar. Each section has its own address (#properties, #units, …).
 */

import { TextButton, DataTable, PageSection } from '@/components/ui';
import { useState } from 'react';
import FileDrop from '@/components/FileDrop';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { importPayrollListing } from '@/lib/payroll-actions';
import { LISTING_COLUMNS, LISTING_GUIDE } from '@/lib/payroll-import';
import UnitsPanel from './UnitsPanel';
import PropertiesPanel from './PropertiesPanel';
import LocationsPanel from './LocationsPanel';
import ManagersPanel from './ManagersPanel';
import RatesPanel from './RatesPanel';
import CalendarPanel from './CalendarPanel';
import TradesPanel from './TradesPanel';
import AccountsPanel from './AccountsPanel';

export default function CodesSections(p: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  const [howTo, setHowTo] = useState(false);
  const unmapped = p.properties.filter((x: any) => x.active && !x.payroll_location);

  return (
    <>
      {/* The section's main action, at its head: properties and their codes come in from Rent Manager's
          listing, never typed in by hand (owner, Nov 2026; PAY-02; at the head, Nov 23 2026). */}
      <PageSection id="properties" title="Properties" sub="Every property comes from Rent Manager’s listing, with the location it bills to and who covers it."
        actions={canEdit ? <FileDrop compact primary busy={busy} label="Load the Rent Manager listing"
          hint={`${LISTING_COLUMNS.length} columns, ${LISTING_COLUMNS[0]} first — .xlsx or .csv`}
          onFile={async (b64) => { await run(() => importPayrollListing(b64)); }} /> : undefined}>
      {canEdit && (
          <div className="n-card">
            <div className="n-card-body">
              <p className="n-sub n-m0">
                Every property here comes from Rent Manager: the listing adds a property it has not
                seen and refreshes what changed. A code that has left the file is retired, not
                deleted, so old runs stay readable, and a code added by hand under a property is
                left alone.{' '}
                <TextButton onClick={() => setHowTo((v) => !v)}>
                  {howTo ? 'Hide the column list' : 'How the file has to be laid out'}
                </TextButton>
              </p>

              {howTo && (
                <div className="n-stack tight n-mt-4">
                  <p className="n-footnote n-measure n-m0">
                    One row per code, one sheet, and a header row on top — the upload checks that
                    the first cell reads <span className="n-tabular">{LISTING_COLUMNS[0]}</span> and
                    works by position after that, so the columns must be in this order with none
                    missing. Leave a cell empty rather than removing its column. Extra columns to
                    the right of the last one are ignored.
                  </p>
                  <DataTable<any> compact stickyKey="payroll.setup.listing-guide" caption="How the listing file is laid out"
                    rows={LISTING_GUIDE as any[]} rowKey={(g) => g.column}
                    columns={[
                      { key: 'letter', label: 'Col', render: (g) => <span className="n-mono n-muted">{g.letter}</span> },
                      { key: 'column', label: 'Header', render: (g) => <span className="n-mono n-nowrap">
                        {g.column}
                        {g.required && <>{' '}<span className="n-badge gold">required</span></>}
                      </span> },
                      { key: 'what', label: 'What goes in it', render: (g) => <span className="n-small">{g.what}</span> },
                    ]} />
                </div>
              )}
            </div>
          </div>
        )}

      {unmapped.length > 0 && (
        <div className="n-alert warn">
          <strong>{unmapped.length} propert{unmapped.length === 1 ? 'y has' : 'ies have'} a
          location that is not mapped to a bill.</strong> Set it under Billing below, or nothing at
          those properties can be billed.
        </div>
      )}

        <PropertiesPanel properties={p.properties} departments={p.departments} foundation={p.foundation}
          options={p.options} locations={p.locations} listingLocations={p.listingLocations} />
      </PageSection>
      <PageSection id="units" title="Codes & units" sub="Each Fingercheck job code and the unit or property it bills to.">
        <UnitsPanel units={p.units} properties={p.properties} foundation={p.foundation} />
      </PageSection>
      <PageSection id="trades" title="Maintenance & security" sub="The departments, which properties each covers, and who worked on them in the latest pull.">
        <TradesPanel departments={p.departments} properties={p.properties} groups={p.groups} foundation={p.foundation}
          onDept={p.onDept} onDeptPeriod={p.onDeptPeriod} />
      </PageSection>
      <PageSection id="managers" title="Managers" sub="Who manages which property, and the units each manager’s pay divides over.">
        <ManagersPanel assignments={p.assignments} properties={p.properties} foundation={p.foundation} />
      </PageSection>
      {/* Locations and accounts both say where the money lands: one section (owner, Nov 23 2026). The old
          addresses (#locations, #accounts) still land on their part of it. */}
      <PageSection id="billing" title="Billing" sub="Where each location’s payroll is billed, the GL accounts each kind of line posts to, and the invoices Nova raises.">
        <div id="locations" className="n-stack">
          <LocationsPanel locations={p.locations} listingLocations={p.listingLocations} />
        </div>
        <div id="accounts" className="n-stack">
          <AccountsPanel glAccounts={p.glAccounts} targets={p.targets}
            properties={p.properties} groups={p.groups} />
        </div>
      </PageSection>
      <PageSection id="rates" title="Rates & rules" sub="Employer tax, Nova’s fee, workers’ comp, overtime and the working day.">
        <RatesPanel kinds={p.kinds} rates={p.rates} />
      </PageSection>
      <PageSection id="calendar" title="Pay calendar" sub="Each kind of run and its pay periods.">
        <CalendarPanel runTypes={p.runTypes} periods={p.periods} />
      </PageSection>
    </>
  );
}
