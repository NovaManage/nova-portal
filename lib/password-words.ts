/**
 * The rules Supabase Auth is configured to enforce, and the words for saying
 * which one is not met yet.
 *
 * The symbol rule is the fussy one. Supabase does not count "any character
 * that is not a letter or a digit" — it counts a fixed list, and a space, a
 * curly quote off a phone keyboard or an accented letter is not on it. A field
 * that accepted those would light up green and then be refused by the server
 * with a wall of punctuation as the explanation, so the list is checked here
 * and named in plain words.
 */

export const PASSWORD_SYMBOLS = '!@#$%^&*()_+-=[]{};\'\\:"|<>?,./`~';

const hasSymbol = (p: string) => p.split('').some((c) => PASSWORD_SYMBOLS.includes(c));

export const PASSWORD_RULES = [
  { key: 'len',   label: 'At least 8 characters', need: 'at least 8 characters',
    test: (p: string) => p.length >= 8 },
  { key: 'lower', label: 'A lowercase letter',    need: 'a lowercase letter',
    test: (p: string) => /[a-z]/.test(p) },
  { key: 'upper', label: 'An uppercase letter',   need: 'an uppercase letter',
    test: (p: string) => /[A-Z]/.test(p) },
  { key: 'digit', label: 'A number',              need: 'a number',
    test: (p: string) => /\d/.test(p) },
  { key: 'sym',   label: 'A symbol: ! ? @ # $',   need: 'a symbol, such as ! ? @ # or $',
    test: hasSymbol },
];

export const passwordOk = (p: string) => PASSWORD_RULES.every((r) => r.test(p));

const inWords = (list: string[]) => list.length < 2 ? (list[0] ?? '')
  : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/**
 * Why a password cannot be used yet, as a sentence — or null when it can.
 * Pressing the button and being told is kinder than a button that will not
 * press and does not say why.
 */
export function passwordProblem(p: string): string | null {
  if (!p) return 'Choose a password first.';
  const missing = PASSWORD_RULES.filter((r) => !r.test(p));
  if (!missing.length) return null;

  const stray = p.split('').filter((c) => !/[A-Za-z0-9]/.test(c)
    && !PASSWORD_SYMBOLS.includes(c));
  const note = missing.some((r) => r.key === 'sym') && stray.length
    ? ` A space or a character like “${stray[0]}” does not count as a symbol here —`
      + ' use one of ! ? @ # $ % & * - + = .'
    : '';

  return `Your password still needs ${inWords(missing.map((r) => r.need))}.${note}`;
}
