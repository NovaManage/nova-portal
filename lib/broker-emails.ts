/**
 * What we say to brokers, and when.
 *
 * The portal sends the opening request and sets Reply-To to the office mailbox,
 * so every answer lands in one place regardless of who pressed send. After
 * that the conversation belongs to that mailbox: a follow-up has to be a reply
 * inside the existing thread, or the broker loses the history and answers into
 * a new one. So follow-ups are produced here as text to paste into a reply,
 * never sent independently.
 */

/**
 * Every email in the renewal process asks for replies to the office mailbox, whoever sends it and
 * however it goes (owner, Nov 26 2026). One constant for the portal (lib/office-mailbox.ts).
 */
export { OFFICE_MAILBOX } from '@/lib/office-mailbox';

export type EmailKind =
  | 'shop_request' | 'new_broker_request' | 'market_list_request' | 'reminder'
  | 'match_invitation' | 'decline_notice' | 'bind_instruction'
  // Questions on a quote's review, and asking for a corrected binder or policy: each followed up until
  // answered (owner, Dec 2 2026). The renewal writes their words from what is open; these are the fallback.
  | 'quote_questions' | 'bind_correction';

export type TemplateContext = {
  brokerName: string | null;
  brokerageName: string | null;
  policyNumber: string;
  policyType: string;
  properties: string[];
  entity: string | null;
  expirationDate: string;      // already formatted for reading
  incumbentDue: string;
  othersDue: string;
  /** Null when the sender may not see it (Policies › Money and accruals): the email leaves it out. */
  currentPremium: string | null;
  isIncumbent: boolean;
  bestPremium?: string | null; // used only for the invitation to match
  replyTo: string;
};

export type Template = {
  subject: string;
  body: string;
  /** True when the portal sends it; false when it must go as a reply by hand. */
  sendable: boolean;
  note: string;
};

const list = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

export const EMAIL_LABEL: Record<EmailKind, string> = {
  shop_request:        'Ask them to shop it',
  new_broker_request:  'Ask a new broker for a quote',
  market_list_request: 'Chase the loss runs and market list',
  reminder:            'Chase a quote that is due',
  match_invitation:    'Invite the incumbent to match',
  decline_notice:      'Tell a broker we are placing elsewhere',
  bind_instruction:    'Instruct them to bind',
  quote_questions:     'Ask questions on their quote',
  bind_correction:     'Ask for a corrected binder or policy',
};

export function template(kind: EmailKind, c: TemplateContext): Template {
  const who = c.brokerName ? c.brokerName.split(' ')[0] : 'there';
  const where = c.properties.length ? list(c.properties) : (c.entity ?? 'the account');
  // The type is frequently already part of the number, so only add it when it
  // is not: "GL GL 2000417" reads like a mistake.
  const numberHasType = c.policyType
    && c.policyNumber.toUpperCase().startsWith(c.policyType.toUpperCase());
  const subjectTail = `${numberHasType ? '' : c.policyType + ' '}${c.policyNumber} — ${where}`;
  /* The message ends where the signature starts: the name, the firm and the
     contacts are in the signature block the portal attaches when it sends, so
     repeating them here printed the same thing twice. Only the reply address
     is worth saying in words, because it is not the sender's own. */
  const sign = `\n\nPlease reply to ${c.replyTo}, so the whole office sees your answer.`
    + '\n\nThank you,';

  switch (kind) {
    case 'shop_request':
      return {
        sendable: true,
        note: 'Sent by the portal. Replies go to the office mailbox.',
        subject: `Renewal — ${subjectTail}`,
        body:
`Hello ${who},

${c.policyNumber} (${c.policyType}) covering ${where} expires on ${c.expirationDate}. \
Please start marketing the renewal.
${c.currentPremium ? `\nThe current annual premium is ${c.currentPremium}.\n` : ''}
We need all of the following by ${c.incumbentDue}, together rather than as they \
come — chasing them one at a time is what makes a renewal late:

  1. Your best quote, showing the carrier, the limits, the deductibles, and the \
full premium with taxes and fees separately.
  2. Five years of currently valued loss runs.
  3. Your market list: every carrier approached and what each one said, including \
declinations and the reason given.

With the quote please also confirm:

  • every exclusion and any sub-limit that differs from the expiring policy
  • that Nova Realty Management is named as additional insured
  • any subjectivities, inspections or forms needed before binding

The loss runs and the market list are needed whether or not you win the renewal: \
we market every account, and the list keeps other brokers from going back to the \
same carriers, which protects your submissions as much as our result.${sign}`,
      };

    case 'new_broker_request':
      return {
        sendable: true,
        note: 'Sent by the portal. Replies go to the office mailbox.',
        subject: `Quote request — ${subjectTail}`,
        body:
`Hello ${who},

We would like a quote for the renewal of our ${c.policyType} policy covering ${where}. The current policy expires on ${c.expirationDate}${c.currentPremium ? ` and the annual premium today is ${c.currentPremium}` : ''}.

Please send your best terms by ${c.othersDue}, on the same cover we hold today. We can send you the current policy and five years of loss runs — just ask.

With the quote please confirm:

  • the carrier, the limits, the deductibles, and the premium with taxes and fees
  • every exclusion and any sub-limit
  • that Nova Realty Management is named as additional insured${sign}`,
      };

    case 'market_list_request':
      return {
        sendable: false,
        note: 'Send as a reply inside the original thread, so the broker keeps the context.',
        subject: `Re: Renewal — ${subjectTail}`,
        body:
`Hello ${who},

Thank you for the terms on ${c.policyNumber}.

Two of the three things we asked for are still outstanding: five years of \
currently valued loss runs, and the market list showing which carriers you \
approached and what each one said.

Both were due with the quote on ${c.incumbentDue}. We cannot finish marketing \
the account without them.${sign}`,
      };

    case 'reminder':
      return {
        sendable: false,
        note: 'Send as a reply in the thread — a fresh email reads as though we lost track.',
        subject: `Re: Renewal — ${subjectTail}`,
        body:
`Hello ${who},

A reminder that we need your terms on ${c.policyNumber} by ${
  c.isIncumbent ? c.incumbentDue : c.othersDue}. \
The policy expires on ${c.expirationDate}.

If you are waiting on a carrier, tell us which and we will work around the timing. \
If you have no market, say so and we will stop chasing.${sign}`,
      };

    case 'match_invitation':
      return {
        sendable: false,
        note: 'Send as a reply. The incumbent should see the original request above it.',
        subject: `Re: Renewal — ${subjectTail}`,
        body:
`Hello ${who},

We have completed marketing on ${c.policyNumber}.

We have terms in hand at ${c.bestPremium ?? 'a lower premium'} on coverage we \
consider equivalent or broader. Before we make a decision we want to give you \
the opportunity to match or better it.

Please come back by ${c.othersDue}. If you can hold the account we would rather \
keep it with you — but the difference has to be closed.${sign}`,
      };

    case 'decline_notice':
      return {
        sendable: false,
        note: 'Send as a reply, so the thread shows how it was decided.',
        subject: `Re: Renewal — ${subjectTail}`,
        body:
`Hello ${who},

Thank you for quoting ${c.policyNumber}. We are placing this renewal elsewhere \
this year.

Your submission was competitive and we would like you to see the account again \
next term. If you would like feedback on where it landed, ask and we will tell \
you what we can.${sign}`,
      };

    case 'quote_questions':
      return {
        sendable: false,
        note: 'Send as a reply to their quote, so the questions sit under it.',
        subject: `Re: Renewal — ${subjectTail} — questions on the quote`,
        body:
`Hello ${who},

Thank you for the quote on ${c.policyNumber}. Before we rely on it, please confirm \
the exclusions in writing and answer the points below.${sign}`,
      };

    case 'bind_correction':
      return {
        sendable: false,
        note: 'Send as a reply to the binder, so they see what to correct.',
        subject: `Re: Renewal — ${subjectTail} — binder to correct`,
        body:
`Hello ${who},

The binder on ${c.policyNumber} does not match the quote we accepted. Please have it \
corrected and send the corrected binder.${sign}`,
      };

    case 'bind_instruction':
      return {
        sendable: false,
        note: 'Send as a reply so the quoted terms sit directly above the instruction.',
        subject: `Re: Renewal — ${subjectTail} — bind`,
        body:
`Hello ${who},

Please bind ${c.policyNumber} on the terms quoted, effective ${c.expirationDate}.

Before issuance please confirm:

  • Nova Realty Management is named as additional insured
  • the limits, deductibles and sub-limits are exactly as quoted
  • every subjectivity has been satisfied, or tell us what is outstanding

Send the binder, the invoice, and the finance agreement if the premium is being \
financed.${sign}`,
      };
  }
}
