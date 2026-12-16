/**
 * Keeps real people out of CI's database snapshot (supabase/ci/), which is committed to this public repository.
 *
 * The test project is meant to hold invented data only, but some of its older rows and one column default still
 * carry what the private-data check (scripts/check-private.mts) refuses: a person's name, a staff first name, a
 * personal email, a policy number (Dec 16 2026). Each finding is replaced by a neutral stand-in that is numbered,
 * so rows stay distinct under unique keys and every setting still has a value. The findings themselves are never
 * printed: a CI log on a public repository is public too.
 */
import { check, type Finding } from '../check-private.mts';

type Allow = Parameters<typeof check>[1];
export type Scrubbed = { files: { path: string; text: string }[]; replaced: Record<Finding['rule'], number> };

export function standIn(rule: Finding['rule'], n: number): string {
  switch (rule) {
    case 'name': return `Invented person ${n}`;
    case 'staff': return `Someone${n}`;
    case 'email': return `someone${n}@example.com`;
    case 'policy': return `TEST-${String(n).padStart(6, '0')}`;
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** One pass: replaces every finding in the files with its stand-in; the same text gets the same stand-in everywhere. */
function pass(files: { path: string; text: string }[], allow: Allow, common: Set<string>, chosen: Map<string, string>,
  replaced: Scrubbed['replaced'], next: () => number) {
  const found = check(files, allow, common);
  return {
    found: found.length,
    files: files.map((f) => {
      const mine = found.filter((x) => x.file === f.path);
      if (!mine.length) return f;
      const lines = f.text.split('\n');
      for (const x of mine) {
        const key = `${x.rule}:${x.text}`;
        if (!chosen.has(key)) chosen.set(key, standIn(x.rule, next()));
        const to = chosen.get(key)!;
        // A staff first name is matched as a whole word only; anything else wherever it stands on its line.
        const re = x.rule === 'staff' ? new RegExp(`(?<![A-Za-z0-9_])${escape(x.text)}(?![A-Za-z0-9_])`, 'g') : new RegExp(escape(x.text), 'g');
        const before = lines[x.line - 1];
        let after = before.replace(re, to);
        // The check reads names with their accents taken off: when the text as written doesn't match, the line
        // is taken without accents too.
        if (after === before) after = fold(before).replace(re, to);
        lines[x.line - 1] = after;
        if (after !== before) replaced[x.rule]++;
      }
      return { path: f.path, text: lines.join('\n') };
    }),
  };
}

/**
 * Replaces every finding in the files with its stand-in, the same text with the same stand-in everywhere, pass after
 * pass until nothing more is found or nothing more changes (a stand-in can leave a neighbouring word looking like
 * half of a new name).
 */
export function scrub(files: { path: string; text: string }[], allow: Allow, common: Set<string>): Scrubbed {
  const replaced: Scrubbed['replaced'] = { name: 0, staff: 0, email: 0, policy: 0 };
  const chosen = new Map<string, string>();
  let n = 0;
  let out = files;
  for (let i = 0; i < 5; i++) {
    const r = pass(out, allow, common, chosen, replaced, () => ++n);
    const same = r.files.every((f, k) => f.text === out[k].text);
    out = r.files;
    if (!r.found || same) break;
  }
  return { files: out, replaced };
}
