import { refusalAll } from '@/lib/permissions/server';

/**
 * Who may call a route that reads documents and spends on the model.
 *
 * Being signed in was the only test, so anyone — including the payroll reviewer, who
 * has no part of Insurance at all — could run readings. Now it takes "Read with AI" on the page
 * the reading fills in: Policies › Read documents with AI, or Renewals › Read quotes with AI
 * (owner, Nov 2026). Each action needs its page at Edit. The monthly AI budget is the limit
 * (lib/ai ask()); the usage log is written for anyone who can open a page, so the spend is recorded.
 *
 * null when they may; otherwise a plain sentence for the screen.
 */
export async function aiReadRefusal(sb: any, page: 'insurance.policies' | 'insurance.renewals'): Promise<string | null> {
  return refusalAll(sb, [[page === 'insurance.policies' ? 'insurance.read_documents_ai' : 'insurance.renewals_ai', 'allow']]);
}
