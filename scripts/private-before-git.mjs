#!/usr/bin/env node
/**
 * Claude Code hook (PreToolUse on Bash, .claude/settings.json): before a `git commit` or `git push`,
 * runs check:private on the working tree and blocks the command (exit 2) when it finds a real
 * person's name, a personal email or a real policy number. The repository is public (Dec 2 2026), so
 * the check has to run before anything leaves the session, not only in CI after a push.
 */
import { execFileSync } from 'node:child_process';

let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  let command = '';
  try { command = JSON.parse(input)?.tool_input?.command ?? ''; } catch { process.exit(0); }
  if (!/\bgit\b[^|;&]*\b(commit|push)\b/.test(command)) process.exit(0);
  try {
    execFileSync('node', ['--experimental-strip-types', '--no-warnings', 'scripts/check-private.mts'],
      { cwd: process.env.CLAUDE_PROJECT_DIR || process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    process.exit(0);
  } catch (e) {
    const out = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').slice(0, 40).join('\n');
    process.stderr.write(`${out}\nBlocked: take the real information out before committing or pushing (CLAUDE.md, "No real people").\n`);
    process.exit(2);
  }
});
