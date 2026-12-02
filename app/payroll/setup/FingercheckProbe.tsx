'use client';

import { useState } from 'react';
import { useCan } from '@/components/Session';
import { Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Disclosure, type Tone } from '@/components/ui';
import { runFingercheckProbe, type ProbeLine } from '@/lib/fingercheck-actions';

const CHIP: Record<ProbeLine['outcome'], Tone> = { ok: 'ok', empty: 'warn', failed: 'stop' };
const SAID: Record<ProbeLine['outcome'], string> = { ok: 'Answered', empty: 'Answered, empty', failed: 'Failed' };

/**
 * A read-only call to each Fingercheck endpoint, for admins: the status and
 * how many records each returned. Nothing is kept.
 */
export default function FingercheckProbe({ last, connected = true }: { last: ProbeLine[]; connected?: boolean }) {
  const canProbe = useCan('payroll.fingercheck_diagnostics', 'allow');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<ProbeLine[]>(last);
  const [error, setError] = useState<string | null>(null);

  if (!canProbe) return null;

  return (
    <Card>
      <CardHead title="Fingercheck connection test"
        sub="Calls each Fingercheck endpoint once for Sep 27 – Oct 10, 2026 and says what came back. It only reads, and nothing is stored." />
      <CardBody>
        <div className="n-stack">
        {/* Said in words before anyone tests: without the keys every call fails, and the reason was
            otherwise only a column of dashes. The setting names are folded for whoever sets them. */}
        {!connected && (
          <Alert tone="warn" title="Fingercheck is not connected on this server.">
            Every call below will fail until it is. Whoever looks after the portal can connect it.
            <Disclosure summary="Technical details">
              <p className="n-sub n-m0">FINGERCHECK_API_KEY and FINGERCHECK_CLIENT_SECRET are not set in Vercel.</p>
            </Disclosure>
          </Alert>
        )}
        <div><Button busy={busy} onClick={async () => {
          setBusy(true); setError(null);
          const r = await runFingercheckProbe();
          setBusy(false);
          if (r.ok === true) setLines(r.lines);
          else setError((r as { error: string }).error);
        }}>
          Test the connection
        </Button></div>

        {error && <Alert tone="stop" title="The test could not run.">{error}</Alert>}

        {lines.length > 0 && (
          <div>
            <DataTable<ProbeLine> compact stickyKey="payroll.fc-probe" caption="Fingercheck connection test"
              rows={lines} rowKey={(l) => l.key}
              columns={[
                { key: 'key', label: 'Key', className: 'n-mono' },
                { key: 'status', label: 'Answer code', kind: 'num', render: (l) => l.status ?? 'No answer' },
                { key: 'rowCount', label: 'Rows', kind: 'num', render: (l) => l.rowCount ?? 'None read' },
                { key: 'outcome', label: 'Outcome', render: (l) => <Badge tone={CHIP[l.outcome]}>{SAID[l.outcome]}</Badge> },
              ]} />
          </div>
        )}
        </div>
      </CardBody>
    </Card>
  );
}
