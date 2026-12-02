import { Alert } from '@/components/ui';

/**
 * A run whose pay period can't be read (the period was removed, or the database refused it).
 * Until Nov 2026 a viewer's runs came back without their periods and these pages failed with
 * "This page didn't load"; now they say so and the rest of Payroll still opens.
 */
export function PeriodUnreadable() {
  return (
    <Alert tone="warn" title="This run’s pay period can’t be read">
      Its dates aren’t available to you, so its figures can’t be worked out here. Ask whoever manages
      permissions to check your Payroll access, or open another run.
    </Alert>
  );
}
