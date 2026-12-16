'use client';

/**
 * Insurance › Reports (owner, Nov 27 2026). Cash comes first: what goes out each month, for any
 * property, group or entity, is what the portal was built to answer (a budget asks for January's
 * insurance cash). Then the expense by month as the journals spread it (escrowed policies included),
 * then what the programme costs and where, each property over the years, and by building.
 */

import { useEffect } from 'react';
import { Tabs, useSticky } from '@/components/ui';
import AnalyticsView from './AnalyticsView';
import MoneyByMonth, { type MoneyData } from './MoneyByMonth';
import HistoryTable from '../history/HistoryTable';
import BuildingTable from '../history/BuildingTable';
import type { Foundation } from '@/lib/property-foundation';

type Tab = 'cash' | 'expense' | 'analytics' | 'history' | 'buildings';
const TABS: Tab[] = ['cash', 'expense', 'analytics', 'history', 'buildings'];

export default function ReportsView({ analytics, money, history, buildings, hidden, startTab, foundation }: {
  analytics: any | null; money?: MoneyData | null; history: any[]; buildings: any[]; hidden?: React.ReactNode; startTab?: string;
  /** The property foundation, for the one property filter every tab shares. */
  foundation: Foundation;
}) {
  const [tab, setTab] = useSticky<Tab>('ins.reports.tab', 'cash');
  useEffect(() => {
    // A link that names a tab (an old History link) wins over the one remembered.
    if (startTab && TABS.includes(startTab as Tab)) setTab(startTab as Tab);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startTab]);
  const shown: Tab = TABS.includes(tab) ? tab : 'cash';
  return (
    <>
      <Tabs label="Reports" value={shown} onChange={setTab} idPrefix="rptab" items={[
        { key: 'cash', label: 'Cash by month' },
        { key: 'expense', label: 'Expense by month' },
        { key: 'analytics', label: 'What it costs' },
        { key: 'history', label: 'By property over time' },
        { key: 'buildings', label: 'By building', count: new Set(buildings.filter((b: any) => b.building !== 'Rest of the property').map((b: any) => b.property_id)).size || null },
      ]} />
      <div role="tabpanel" id={`rptab-panel-${shown}`} aria-labelledby={`rptab-${shown}`} className="n-stack">
        {shown === 'cash' && (money ? <MoneyByMonth data={money} mode="cash" foundation={foundation} /> : hidden)}
        {shown === 'expense' && (money ? <MoneyByMonth data={money} mode="expense" foundation={foundation} /> : hidden)}
        {shown === 'analytics' && (analytics ? <AnalyticsView {...analytics} foundation={foundation} /> : hidden)}
        {shown === 'history' && <HistoryTable rows={history} foundation={foundation} />}
        {shown === 'buildings' && <BuildingTable rows={buildings} foundation={foundation} />}
      </div>
    </>
  );
}
