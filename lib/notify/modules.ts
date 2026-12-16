/**
 * The name each part of the portal signs its emails with: "Nova Management · Payroll". One list for
 * every module, Leasing and Inventory included (before, the email footer knew only four modules and
 * printed the key in lower case). Pure; lib/mailer.ts uses it for every email's footer.
 */
export const MAIL_MODULES = {
  portal: 'Portal',
  insurance: 'Insurance',
  payroll: 'Payroll',
  collections: 'Collections',
  compliance: 'Compliance',
  leasing: 'Leasing',
  inventory: 'Inventory',
  admin: 'Administration',
} as const;
export type MailModule = keyof typeof MAIL_MODULES;

/** The footer's words for a module; anything unknown is the portal's. */
export const mailModuleLabel = (m: string | null | undefined): string => MAIL_MODULES[(m ?? 'portal') as MailModule] ?? MAIL_MODULES.portal;
