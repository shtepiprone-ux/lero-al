// node --test scripts/quality/changed-lines-coverage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { addedLines, statementLines, evaluate } from './changed-lines-coverage.mjs';

// Task 1280 (owner, 2027-01-01, on pull request 48): a failing test hid the changed-line check, so the run after it showed the second fault alone.
const AFTER_TESTS = "${{ !cancelled() && steps.tests.conclusion != 'skipped' }}";

/** What keeps CI from running the changed-line check after a failing test. An empty or unread file is a problem too. */
export function coverageAfterFailureProblems(workflow, config) {
  const steps = yaml.load(workflow)?.jobs?.unit?.steps ?? [];
  const tests = steps.filter((s) => /\bnpm test -- --coverage\b/.test(s.run ?? ''));
  const check = steps.filter((s) => /\bchanged-lines-coverage\.mjs\b/.test(s.run ?? ''));
  const out = [];
  if (tests.length !== 1 || check.length !== 1) return [`the job unit holds ${tests.length} test step(s) and ${check.length} changed-line step(s), one of each is needed`];
  if (steps.indexOf(check[0]) < steps.indexOf(tests[0])) out.push('the changed-line step stands before the tests');
  if (tests[0].id !== 'tests') out.push('the test step has no id `tests`');
  if (check[0].if !== AFTER_TESTS) out.push(`the changed-line step runs \`if: ${check[0].if}\`, not \`if: ${AFTER_TESTS}\``);
  if ([...tests, ...check].some((s) => 'continue-on-error' in s)) out.push('a step of the two has continue-on-error');
  // the text after `coverage: {`, each line of it read from its start, so a commented line counts for nothing
  const coverage = String(config).split(/^\s*coverage:\s*\{/m)[1] ?? '';
  if (!/^\s*reportOnFailure:\s*true\s*,/m.test(coverage)) out.push('vitest.config.ts does not write the coverage report when a test fails');
  return out;
}

const repository = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('[1280-AC4] CI runs the changed-line check after a failing test, and the report is written for it', () => {
  const workflow = repository('.github/workflows/ci.yml');
  const config = repository('vitest.config.ts');
  assert.deepEqual(coverageAfterFailureProblems(workflow, config), []);
  assert.notDeepEqual(coverageAfterFailureProblems('', config), [], 'an unread workflow');
  assert.notDeepEqual(coverageAfterFailureProblems(workflow, ''), [], 'an unread configuration');
  assert.match(coverageAfterFailureProblems(workflow.replace(`        if: ${AFTER_TESTS}\n`, ''), config).join(), /runs `if: undefined`/);
  assert.match(coverageAfterFailureProblems(workflow.replace(AFTER_TESTS, '${{ always() }}'), config).join(), /runs `if: \$\{\{ always/);
  assert.match(coverageAfterFailureProblems(workflow.replace('        id: tests\n', '        id: tests\n        continue-on-error: true\n'), config).join(), /continue-on-error/);
  assert.match(coverageAfterFailureProblems(workflow, config.replace('reportOnFailure: true', '// reportOnFailure: true')).join(), /does not write the coverage report/);
});

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,0 +2,3 @@',
  '+x', '+y', '+z',
  '@@ -10 +12 @@',
  '+w',
  'diff --git a/src/gone.ts b/src/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
].join('\n');

const entry = (lines) => ({
  statementMap: Object.fromEntries(lines.map(([line], i) => [String(i), { start: { line }, end: { line } }])),
  s: Object.fromEntries(lines.map(([, n], i) => [String(i), n])),
});

test('added lines come from the new side of each hunk; deleted files are ignored', () => {
  const a = addedLines(DIFF);
  assert.deepEqual([...a.get('src/a.ts')], [2, 3, 4, 12]);
  assert.equal(a.has('src/gone.ts'), false);
});

test('a line is covered when any statement starting on it ran', () => {
  const m = statementLines(entry([[2, 0], [2, 3], [5, 0]]));
  assert.equal(m.get(2), true);
  assert.equal(m.get(5), false);
});

test('covered changes pass; an untested changed file and low coverage fail', () => {
  const added = new Map([['src/a.ts', new Set([2, 3, 4])], ['src/b.ts', new Set([1])], ['src/a.test.ts', new Set([1])], ['docs/x.ts', new Set([1])]]);
  const ok = evaluate(added, { 'src/a.ts': entry([[2, 1], [3, 1], [4, 0]]), 'src/b.ts': entry([[1, 1]]) }, 70);
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.total, 4);
  const low = evaluate(added, { 'src/a.ts': entry([[2, 1], [3, 0], [4, 0]]), 'src/b.ts': entry([[1, 1]]) }, 80);
  assert.match(low.failures.join(), /coverage 50\.0% < 80%/);
  const none = evaluate(added, { 'src/a.ts': entry([[2, 0], [3, 0]]), 'src/b.ts': entry([[1, 1]]) }, 0);
  assert.match(none.failures.join(), /src\/a\.ts: none of 2/);
  const missing = evaluate(added, { 'src/a.ts': entry([[2, 1]]) }, 0);
  assert.match(missing.failures.join(), /src\/b\.ts: not in the coverage report/);
});

test('a line belongs to the innermost statement that contains it', () => {
  const e = {
    statementMap: { 0: { start: { line: 1 }, end: { line: 10 } }, 1: { start: { line: 4 }, end: { line: 5 } } },
    s: { 0: 1, 1: 0 },
  };
  const m = statementLines(e);
  assert.equal(m.get(2), true);
  assert.equal(m.get(4), false);
  assert.equal(m.get(5), false);
  assert.equal(m.get(11), undefined);
});

test('lines without a statement (types, comments, braces) do not count', () => {
  const r = evaluate(new Map([['src/t.ts', new Set([1, 2, 3])]]), { 'src/t.ts': entry([[2, 1]]) }, 100);
  assert.equal(r.total, 1);
  assert.deepEqual(r.failures, []);
});
