/**
 * The run sign-off's fields (owner, Nov 2026): a "Needs change" answer names which of these is
 * wrong, and the office fixes each from the sign-off. What each fix does is said here once, so
 * the reviewer's choice, the office's buttons and the confirmations all say the same thing.
 */

export const SIGN_OFF_FIELDS = ['gas', 'position', 'department', 'properties'] as const;
export type SignOffField = typeof SIGN_OFF_FIELDS[number];

export const SIGN_OFF_LABEL: Record<SignOffField, string> = {
  gas: 'Gas', position: 'Position', department: 'Department', properties: 'SBM properties',
};

/** What the reviewer is asked when she ticks a field: the sign-off is about each person's defaults. */
export const SIGN_OFF_ASK: Record<SignOffField, string> = {
  gas: 'They should be set to get gas and are not, or the other way round',
  position: 'Their usual position is wrong',
  department: 'Their usual department is wrong',
  properties: 'Their department covers the wrong SBM properties',
};

/** Where each default is kept, for the office. */
export const SIGN_OFF_WHERE: Record<SignOffField, string> = {
  gas: 'Whether they get gas is the portal’s gas setting, on Payroll setup › Employee defaults: set it here. Gas already on a time card is changed in Fingercheck.',
  position: 'Their usual position is their record in Fingercheck. If they should always be billed as one position, whatever Fingercheck says, set it here.',
  department: 'Their usual department is their record in Fingercheck.',
  properties: 'The SBM properties a department covers are set on each property, on Payroll setup › Properties.',
};

/** The Payroll setup section a default is kept in, when it is kept in the portal. */
export const SIGN_OFF_SETUP: Partial<Record<SignOffField, { href: string; label: string }>> = {
  gas: { href: '/payroll/setup#employees', label: 'Open Employee defaults' },
  position: { href: '/payroll/setup#employees', label: 'Open Employee defaults' },
  properties: { href: '/payroll/setup#properties', label: 'Open Properties on Payroll setup' },
};

/** Fingercheck, where an employee's record and time cards are changed. The portal never writes to it. */
export const FINGERCHECK_URL = 'https://app.fingercheck.com';

/** "Department, Position": the fields a row asks to change, in words. */
export const fieldList = (fs: string[]) => fs.map((f) => SIGN_OFF_LABEL[f as SignOffField] ?? f).join(', ');
