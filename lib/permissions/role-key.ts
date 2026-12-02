/**
 * A role's key from its name, always one the database takes (save_role: a letter first, then letters,
 * digits or _, two to 41 characters). "2nd shift" or "A" used to give a key it refused (security review R6).
 */
export const roleKeyOf = (label: string): string => {
  const k = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36);
  if (/^[a-z][a-z0-9_]{1,40}$/.test(k)) return k;
  return `role_${k}`.replace(/_+$/, '').slice(0, 40);
};
