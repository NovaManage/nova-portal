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

/** Replaces every finding in the files with its stand-in; the same text gets the same stand-in everywhere. */
export function scrub(files: { path: string; text: string }[], allow: Allow, common: Set<string>): Scrubbed {
  const found = check(files, allow, common);
  const replaced: Scrubbed['replaced'] = { name: 0, staff: 0, email: 0, policy: 0 };
  const chosen = new Map<string, string>();
  let n = 0;
  const out = files.map((f) => {
    const mine = found.filter((x) => x.file === f.path);
    if (!mine.length) return f;
    const lines = f.text.split('\n');
    for (const x of mine) {
      const key = `${x.rule}:${x.text}`;
      if (!chosen.has(key)) chosen.set(key, standIn(x.rule, ++n));
      const to = chosen.get(key)!;
      // A staff first name is matched as a whole word only; anything else wherever it stands on its line.
      const re = x.rule === 'staff' ? new RegExp(`(?<![A-Za-z0-9_])${escape(x.text)}(?![A-Za-z0-9_])`, 'g') : new RegExp(escape(x.text), 'g');
      const before = lines[x.line - 1];
      lines[x.line - 1] = before.replace(re, to);
      if (lines[x.line - 1] !== before) replaced[x.rule]++;
    }
    return { path: f.path, text: lines.join('\n') };
  });
  return { files: out, replaced };
}
