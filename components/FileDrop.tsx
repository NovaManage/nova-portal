'use client';

import { FileDrop } from '@/components/ui';

/** Spreadsheets and CSV exports: what the payroll uploads take unless told otherwise. */
const SHEETS = '.csv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * The system's FileDrop (components/ui) with a spreadsheet as the default file type, kept at
 * this address for the pages that import it. The drop area, the compact button and what is
 * said under them all come from the design system.
 */
export default function SheetDrop({ accept = SHEETS, ...rest }: React.ComponentProps<typeof FileDrop>) {
  return <FileDrop accept={accept} {...rest} />;
}
