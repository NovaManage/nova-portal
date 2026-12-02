/**
 * What the sign-in pages tell someone when a password or a link is refused.
 *
 * Run with: npm run test:password
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { passwordOk, passwordProblem, PASSWORD_SYMBOLS } from '../lib/password-words.ts';
import { signInWhy, newPasswordWhy, linkWhy, linkErrorText } from '../lib/auth-words.ts';
import { authFragmentTarget } from '../lib/auth-fragment.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

check('a password that meets every rule has no problem', () => {
  assert.equal(passwordProblem('Novahouse1!'), null);
  assert.equal(passwordOk('Novahouse1!'), true);
});

check('an empty box asks for a password rather than listing five rules', () => {
  assert.equal(passwordProblem(''), 'Choose a password first.');
});

check('what is missing is named, and nothing else is', () => {
  const why = passwordProblem('novahouse')!;
  assert.match(why, /an uppercase letter, a number and a symbol/);
  assert.doesNotMatch(why, /lowercase|8 characters/);
});

check('one missing rule reads as a sentence, not a list', () => {
  assert.equal(passwordProblem('Novahouse1'),
    'Your password still needs a symbol, such as ! ? @ # or $.');
});

check('too short is said even when every kind of character is there', () => {
  assert.match(passwordProblem('Nv1!')!, /at least 8 characters/);
});

/* Supabase counts a fixed list of symbols. A space or a character off a phone's
   keyboard looks like a symbol and is not one, which is the mismatch that let a
   green tick turn into a refusal from the server. */
check('a symbol Supabase does not count is not counted here either', () => {
  assert.equal(passwordOk('Novahouse1£'), false);
  const why = passwordProblem('Novahouse1£')!;
  assert.match(why, /needs a symbol/);
  assert.match(why, /does not count as a symbol/);
  assert.match(why, /£/);
});

check('a space is not a symbol', () => {
  assert.equal(passwordOk('Nova house1'), false);
  assert.match(passwordProblem('Nova house1')!, /does not count as a symbol/);
});

check('every symbol Supabase accepts is accepted here', () => {
  for (const c of PASSWORD_SYMBOLS) {
    assert.equal(passwordOk(`Novahouse1${c}`), true, `symbol ${c} should pass`);
  }
});

check('a wrong password says what to do next', () => {
  const said = signInWhy({ code: 'invalid_credentials',
    message: 'Invalid login credentials' });
  assert.doesNotMatch(said, /Invalid login credentials/);
  assert.match(said, /do not go together/);
  assert.match(said, /set a new password/);
});

check('an unknown sign-in error is passed through rather than swallowed', () => {
  assert.equal(signInWhy({ code: 'teapot', message: 'Short and strange' }),
    'Short and strange');
});

check('the old password again is named as the problem', () => {
  assert.match(newPasswordWhy({ code: 'same_password',
    message: 'New password should be different from the old password.' }),
    /password you already have/);
});

check('a spent recovery session asks for a fresh link, not a fresh password', () => {
  assert.match(newPasswordWhy({ status: 401, message: 'Auth session missing!' }),
    /link.*expired|expired.*link/i);
});

/* Bella's link: Supabase dropped the redirect it was given and used the
   project's Site URL, so a live recovery session arrived on the sign-in page,
   which signed nobody in and asked for the old password instead. */
const RECOVERY = '#access_token=eyJabc.def.ghi&expires_at=1793652518&expires_in=3600'
  + '&refresh_token=o2fqfab2h44a&sb=&token_type=bearer&type=recovery';

check('a recovery session dropped on the sign-in page is carried to the handover', () => {
  const to = authFragmentTarget(RECOVERY, '/login');
  assert.equal(to, `/auth/complete?next=%2Freset${RECOVERY}`);
});

check('it is carried from the site root too', () => {
  assert.match(authFragmentTarget(RECOVERY, '/')!, /^\/auth\/complete\?next=%2Freset#/);
});

check('the handover page is left alone, so there is no loop', () => {
  assert.equal(authFragmentTarget(RECOVERY, '/auth/complete'), null);
});

check('an invitation or magic link goes to the welcome page', () => {
  assert.match(authFragmentTarget(RECOVERY.replace('type=recovery', 'type=signup'), '/login')!,
    /next=%2Fwelcome/);
});

check('nothing is moved when there is no session to move', () => {
  assert.equal(authFragmentTarget('', '/login'), null);
  assert.equal(authFragmentTarget('#error_code=otp_expired&error=access_denied', '/login'), null);
  assert.equal(authFragmentTarget('#access_token=abc&type=recovery', '/login'), null);
  assert.equal(authFragmentTarget('#section=gas', '/payroll'), null);
});

check('a link the mail program chopped in half says so', () => {
  const said = linkWhy({ message: 'Invalid JWT structure' });
  assert.doesNotMatch(said, /JWT/);
  assert.match(said, /broke a long link|in one piece/);
});

check('a link error with a % in it reads as written instead of crashing the page', () => {
  // URLSearchParams has already decoded "100%25" to "100%": decoding again used to throw.
  const hash = new URLSearchParams('error=access_denied&error_description=Quota+100%25+used');
  assert.equal(linkErrorText(hash.get('error_description')!), 'Quota 100% used');
  assert.equal(linkErrorText('Email+link+is+invalid+or+has+expired'), 'Email link is invalid or has expired');
  assert.equal(linkErrorText('Still%20encoded'), 'Still encoded');
  assert.equal(linkErrorText('50% off %zz'), '50% off %zz');
});

check('form errors are said on their field, not in a toast: the invitation and the password change (ADM-01)', () => {
  const src = (f: string) => readFileSync(f, 'utf8');
  const actions = src('lib/actions.ts');
  const invite = actions.slice(actions.indexOf('export async function inviteUser'), actions.indexOf('export async function revokeInvite'));
  assert.ok(/field: 'email', error: 'Enter their email address\.'/.test(invite));
  assert.ok(/field: 'email', error: `\$\{existing\.full_name\} already has an account/.test(invite));
  const pw = actions.slice(actions.indexOf('export async function changeOwnPassword'));
  assert.ok(/if \(wrong\) return \{ ok: false, field: 'current'/.test(pw) && /field: 'new', error: 'Use at least 8 characters\.'/.test(pw));
  // A field error raises no toast; the form shows it with aria-invalid.
  assert.ok(/if \(r\.ok \|\| !r\.field\) toast\(/.test(src('lib/useRun.ts')));
  const table = src('app/users/UserTable.tsx');
  assert.ok(/<form id="invite-form" className="n-stack" noValidate/.test(table), 'no browser bubble');
  assert.ok(/error=\{inviteErr\?\.field === 'email' \? inviteErr\.error : undefined\}/.test(table) && /aria-invalid=\{inviteErr\?\.field === 'email'/.test(table));
  const forms = src('app/account/AccountForms.tsx');
  assert.ok(/error=\{pwErr\?\.field === 'current' \? pwErr\.error : null\}/.test(forms));
  assert.ok(/aria-invalid=\{error \? true : undefined\}/.test(src('components/PasswordField.tsx')));
});

check('withdrawing or replacing an invitation checks a row changed before saying the link is dead (security review N1)', () => {
  const actions = readFileSync('lib/actions.ts', 'utf8');
  const revoke = actions.slice(actions.indexOf('export async function revokeInvite'), actions.indexOf('async function inviteToHandOut'));
  const invite = actions.slice(actions.indexOf('export async function inviteUser'), actions.indexOf('export async function revokeInvite'));
  // Both ask what the database asks, so a refusal is said, not swallowed.
  assert.ok(/const INVITE_WRITE[^\n]*\['admin\.people\.invitations', 'edit'\], \['admin\.invite', 'allow'\]/.test(actions));
  assert.ok(/refusalAll\(sb, INVITE_WRITE\)/.test(revoke) && /refusalAll\(sb, INVITE_WRITE\)/.test(invite));
  // The withdrawal reads back what it changed, and says the link still works when nothing did.
  assert.ok(/\.select\('id'\);\n\s*if \(error\) return fail\(error\);\n\s*if \(!took\?\.length\)/.test(revoke));
  assert.ok(/was not withdrawn, so its link still works/.test(revoke));
  assert.ok(!/return \{ ok: true, message: 'Invitation withdrawn[^']*' \};[\s\S]*if \(!took/.test(revoke), 'success only after the check');
  // Replacing an older invitation counts what was withdrawn against what was open, and makes no new one if short.
  assert.ok(/withdrawn\?\.length \?\? 0\) < earlier\.length/.test(invite));
  assert.ok(invite.indexOf('earlier.length) {') < invite.indexOf("from('signup_invites').insert("), 'checked before the new invitation is made');
});

check('an invitation link is on the portal\'s own address, never the page\'s (ADM-11)', () => {
  const table = readFileSync('app/users/UserTable.tsx', 'utf8');
  assert.ok(/const linkFor = \(token: string\) => `\$\{portal\.replace\(/.test(table));
  assert.ok(!/window\.location\.origin\}\/join/.test(table));
  assert.ok(/portal=\{portalUrl\(\)\}/.test(readFileSync('app/users/page.tsx', 'utf8')));
  // The emailed one was already built there; it still is.
  assert.ok(/const url = `\$\{await portalOrigin\(\)\}\/join\/\$\{inv\.token\}`/.test(readFileSync('lib/actions.ts', 'utf8')));
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
