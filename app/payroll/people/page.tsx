import { redirect } from 'next/navigation';

/**
 * People used to have a copy inside Payroll. Access is one list for the whole portal, so
 * there is one People page, under Administration; this address (Payroll's menu, older
 * links and the setup checklist) still works and lands there.
 */
export const dynamic = 'force-dynamic';

export default function PayrollPeople() {
  redirect('/users');
}
