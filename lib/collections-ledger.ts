/**
 * A tenant's ledger as Rent Manager prints it (Tenant > Transactions > Print), rebuilt from the same
 * rows: Rent Manager's API cannot run that print, so the portal lays it out the same way (owner,
 * Dec 2026: "it is nicer, clearer, and easier to read").
 *
 * The rows are every transaction on the account: charges, payments and credits. The ledger the
 * portal built before read only charges and payments, so a credit (a rent credit after a fire, a
 * security deposit applied) was missing and the history was made to tie by an "opening balance"
 * that was really the missing credits. Nothing here leaves a row out.
 *
 * Pure: no Rent Manager or database here, so it is tested on its own (test:collections).
 */

/** One row of Rent Manager's Tenants/{id}/Transactions. */
export type RmTransaction = {
  ID: number | string; TransactionType?: string | null; TransactionDate: string; CreateDate?: string | null;
  Reference?: string | null; Description?: string | null; Comment?: string | null; Amount: number | string;
};

/** One line of the ledger. Money is in integer cents: positive is owed (a charge), negative is paid or credited. */
export type LedgerLine = {
  key: string; type: string; date: string;
  reference: string; description: string; comment: string;
  amount: number; balance: number;
};

export type RmLedger = {
  /** Oldest first, as the balance builds; the page shows them newest first, as Rent Manager does. */
  lines: LedgerLine[];
  /** The running balance after the last line, in cents. */
  balance: number;
  /** The balance Rent Manager holds for the tenant, in cents, when it was read. */
  rmBalance: number | null;
  /** The lines add up to Rent Manager's balance. When they don't, the page says so; it never hides it. */
  ties: boolean;
};

const toCents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const day = (s: unknown) => String(s ?? '').slice(0, 10);
/** Rent Manager pads some text with doubled spaces ("Paid By: A  B"); the page shows it once. */
const tidy = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * The ledger from Rent Manager's rows. Rent Manager orders the account by the transaction date and,
 * on one date, by when each was entered (a payment keyed in before the day's fee comes first): that
 * order is what makes its running balance, so it is kept. Rows with nothing to order them by keep
 * the order Rent Manager sent them in.
 *
 * A charge and a payment can share an ID (Rent Manager numbers them separately), so a row is known
 * by its type and ID together; a row read twice (paging) counts once.
 */
export function rmLedger(rows: RmTransaction[], rmBalance?: number | string | null): RmLedger {
  const seen = new Set<string>();
  const lines = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => {
      const k = `${r.TransactionType ?? ''}:${r.ID}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => day(a.r.TransactionDate).localeCompare(day(b.r.TransactionDate))
      || String(a.r.CreateDate ?? '').localeCompare(String(b.r.CreateDate ?? '')) || a.i - b.i);
  let run = 0;
  const out: LedgerLine[] = lines.map(({ r }) => {
    const amount = toCents(r.Amount);
    run += amount;
    return {
      key: `${r.TransactionType ?? ''}:${r.ID}`, type: String(r.TransactionType ?? ''), date: day(r.TransactionDate),
      reference: tidy(r.Reference), description: tidy(r.Description), comment: tidy(r.Comment),
      amount, balance: run,
    };
  });
  const held = rmBalance == null || rmBalance === '' ? null : toCents(rmBalance);
  return { lines: out, balance: run, rmBalance: held, ties: held == null || held === run };
}

/** 12/09/26: the date as Rent Manager prints it on the ledger. */
export const rmDate = (d: string) => (d.length >= 10 ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(2, 4)}` : d);

/** 1,234.56 or -400.00: an amount as Rent Manager prints it on the ledger (cents in). */
export const rmAmount = (cents: number) =>
  (cents < 0 ? '-' : '') + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
