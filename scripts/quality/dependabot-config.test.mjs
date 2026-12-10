// node --test scripts/quality/dependabot-config.test.mjs
// Task 1184 (owner decision O1184-1, 2026-12-08): Dependabot rebased each open pull request whenever main changed, and
// every rebase ran the whole CI. GitHub's options reference (github/docs a3bdd10f5d01, "rebase-strategy"): "When
// `rebase-strategy` is set to `disabled`, Dependabot stops rebasing pull requests." AC1: every entry disables the
// rebase. AC2: the weekly Monday schedule and the 14- and 30-day cooldowns stay as on main (OWASP Software Supply Chain
// Security). Each rule has a planted case, so an empty problem list is not an empty scan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const config = yaml.load(readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8'));

// the cooldown each ecosystem keeps (main's values)
const COOLDOWN = {
  npm: { 'default-days': 14, 'semver-major-days': 30 },
  'github-actions': { 'default-days': 14 },
};

/** AC1: the entries that leave the automatic rebase on; empty when every entry disables it. */
export function rebaseProblems(cfg) {
  const out = [];
  for (const entry of cfg.updates ?? []) {
    if (entry['rebase-strategy'] !== 'disabled') {
      out.push(`${entry['package-ecosystem']}: rebase-strategy is ${JSON.stringify(entry['rebase-strategy'])}, not "disabled"`);
    }
  }
  return out;
}

/** AC2: why an ecosystem's schedule or cooldown differs from main's; empty when both hold. */
export function scheduleProblems(cfg) {
  const out = [];
  const entries = cfg.updates ?? [];
  for (const [ecosystem, cooldown] of Object.entries(COOLDOWN)) {
    const entry = entries.find((e) => e['package-ecosystem'] === ecosystem);
    if (!entry) {
      out.push(`${ecosystem}: no entry`);
      continue;
    }
    if (entry.schedule?.interval !== 'weekly' || entry.schedule?.day !== 'monday') {
      out.push(`${ecosystem}: schedule is not weekly on Monday`);
    }
    for (const [key, days] of Object.entries(cooldown)) {
      if (entry.cooldown?.[key] !== days) {
        out.push(`${ecosystem}: cooldown.${key} is ${JSON.stringify(entry.cooldown?.[key])}, not ${days}`);
      }
    }
  }
  return out;
}

const clone = (value) => structuredClone(value);

test('AC1: every Dependabot entry has rebase-strategy: disabled', () => {
  assert.ok((config.updates ?? []).length >= 2, 'both ecosystems are configured');
  assert.deepEqual(rebaseProblems(config), []);
});

test('AC1: an entry without rebase-strategy, and one with auto, are reported', () => {
  const planted = clone(config);
  delete planted.updates[0]['rebase-strategy'];
  planted.updates[1]['rebase-strategy'] = 'auto';
  const problems = rebaseProblems(planted);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /rebase-strategy is undefined/);
  assert.match(problems[1], /rebase-strategy is "auto"/);
});

test('AC2: the weekly Monday schedule and the 14- and 30-day cooldowns are kept', () => {
  assert.deepEqual(scheduleProblems(config), []);
});

test('AC2: an entry with a 7-day cooldown is reported', () => {
  const planted = clone(config);
  const npm = planted.updates.find((e) => e['package-ecosystem'] === 'npm');
  npm.cooldown['default-days'] = 7;
  assert.deepEqual(scheduleProblems(planted), ['npm: cooldown.default-days is 7, not 14']);
});
