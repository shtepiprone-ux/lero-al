// The project's internal records stay on the owner's PC (Task 1115, owner decisions O1115-1 and O1115-6, 2026-12-03):
// the public repository never tracks them (its .git/info/exclude hides them, `check-files.mjs` refuses them in its
// index), and a local Git repository without a remote records them. The local checks still read every one of them.
// OWASP OS Command Injection Defense: Git starts with an argument array of constants, never a shell string.
import { spawnSync } from 'node:child_process';

export const INTERNAL_PATHS = ['docs', 'tasks', 'supabase', '.claude', 'CLAUDE.md', 'AGENTS.md', '.githooks'];

/** True when the repository-relative path is an internal path or lies under one. */
export const isInternalPath = (rel) => INTERNAL_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`));

/** Every internal file under `root`: tracked, or untracked and not ignored by a `.gitignore`. `.git/info/exclude`, which
 *  hides them from the public repository, does not apply, so the files the local repository records are listed. */
export function internalFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-per-directory=.gitignore', '--', ...INTERNAL_PATHS], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${(r.stderr || '').trim()}`);
  return [...new Set(r.stdout.split('\0').filter(Boolean))];
}
