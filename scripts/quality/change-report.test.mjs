// node --test scripts/quality/change-report.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, testWeakening, checkWeakenings, controlWeakenings, mayWeaken, lockfileProblems, dependencyChanges, untestedSourceChange, newLockfileVersions, youngLockfileVersions, isNpmName, allowMarkerLines, ALLOW_MARKER } from './change-report.mjs';

// Task 970 review 1 (F1): what the secret scan obeys is the owner's to read.
test('the secret-scan ignore file and any gitleaks config are sensitive paths', () => {
  const c = classify(['.gitleaksignore', '.gitleaks.toml', 'tools/.gitleaks.toml', 'docs/gitleaks.md', 'src/a.ts']);
  assert.deepEqual(c.get('Secret-scan suppressions'), ['.gitleaksignore', '.gitleaks.toml', 'tools/.gitleaks.toml']);
  assert.equal([...c.values()].flat().includes('docs/gitleaks.md'), false);
});

test('every added line with the inline allow marker is listed with its file and line; removed ones are not', () => {
  const diff = [
    'diff --git a/src/config.ts b/src/config.ts',
    'index 1111111..2222222 100644',
    '--- a/src/config.ts',
    '+++ b/src/config.ts',
    '@@ -3,0 +4,2 @@ export const x = 1',
    `+const token = 'ghp_example' // ${ALLOW_MARKER}`,
    '+const other = 2',
    '@@ -9 +11 @@',
    `-const old = 'v' // ${ALLOW_MARKER}`,
    `+const kept = 'v' // ${ALLOW_MARKER}`,
    'diff --git a/notes.md b/notes.md',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/notes.md',
    '@@ -0,0 +1,3 @@',
    '+++ a markdown line that starts with two pluses',
    '+plain',
    `+key ${ALLOW_MARKER}`,
    'diff --git a/gone.txt b/gone.txt',
    'deleted file mode 100644',
    '--- a/gone.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    `-secret ${ALLOW_MARKER}`,
  ].join('\n');
  assert.deepEqual(allowMarkerLines(diff), ['src/config.ts:4', 'src/config.ts:11', 'notes.md:3']);
  assert.deepEqual(allowMarkerLines(''), []);
});

test('product code changed without any test change is refused', () => {
  const src = { code: 'M', path: 'src/modules/companies/actions.ts' };
  assert.deepEqual(untestedSourceChange([src, { code: 'M', path: 'docs/backlog.md' }]), ['src/modules/companies/actions.ts']);
  assert.deepEqual(untestedSourceChange([src, { code: 'A', path: 'src/modules/companies/__tests__/actions.security.test.ts' }]), []);
  assert.deepEqual(untestedSourceChange([src, { code: 'M', path: 'src/stories/patterns/mantine/AuthSheet.stories.tsx' }]), []);
  assert.deepEqual(untestedSourceChange([src, { code: 'D', path: 'src/a.test.ts' }]), ['src/modules/companies/actions.ts']);
  assert.deepEqual(untestedSourceChange([{ code: 'M', path: 'src/a.test.ts' }, { code: 'M', path: 'src/types.d.ts' }]), []);
  assert.deepEqual(untestedSourceChange([{ code: 'D', path: 'src/old.ts' }]), []);
});

test('sensitive paths are grouped; ordinary product files are not', () => {
  const c = classify(['.claude/rules/flow.md', 'CLAUDE.md', '.github/workflows/ci.yml', 'package-lock.json', 'eslint.config.mjs',
    'next.config.ts', 'supabase/migrations/1.sql', 'scripts/quality/check-files.mjs', 'src/app/page.tsx', 'docs/backlog.md']);
  assert.deepEqual(c.get('Agent rules, skills, hooks and settings'), ['.claude/rules/flow.md', 'CLAUDE.md']);
  assert.deepEqual(c.get('CI, repository settings and quality scripts'), ['.github/workflows/ci.yml', 'scripts/quality/check-files.mjs']);
  assert.deepEqual(c.get('Dependencies and package manager'), ['package-lock.json']);
  assert.deepEqual(c.get('Database schema and policies'), ['supabase/migrations/1.sql']);
  assert.deepEqual(classify(['src/proxy.ts', 'src/middleware.ts', 'src/instrumentation.ts']).get('Security-relevant runtime configuration'),
    ['src/proxy.ts', 'src/middleware.ts', 'src/instrumentation.ts']);
  assert.deepEqual(classify(['src/a/x.security.test.ts', 'src/b/y.integration.test.ts', 'src/__tests__/security/proxyFile.test.ts', 'src/c/z.test.ts'])
    .get('Security tests (authorization, authentication, input validation)'),
  ['src/a/x.security.test.ts', 'src/b/y.integration.test.ts', 'src/__tests__/security/proxyFile.test.ts']);
  assert.equal([...c.values()].flat().includes('src/app/page.tsx'), false);
});

test('fewer cases or assertions and new skip/only/todo are flagged', () => {
  const before = "it('a', () => { expect(1).toBe(1); expect(2).toBe(2) })\ntest('b', () => { expect(3).toBe(3) })\n";
  assert.deepEqual(testWeakening(before, before), []);
  assert.deepEqual(testWeakening(before, "it('a', () => { expect(1).toBe(1) })\n"), ['test cases 2 → 1', 'assertions 3 → 1']);
  assert.deepEqual(testWeakening(before, before.replace("it('a'", "it.skip('a'")), ['skip/todo/only 0 → 1']);
  assert.deepEqual(testWeakening(before, before + "it('c', () => { expect(4).toBe(4) })\n"), []);
});

test('lockfile entries must come from the npm registry with an integrity hash', () => {
  const lock = { packages: {
    '': { name: 'app' },
    'node_modules/a': { resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-x' },
    'node_modules/b': { resolved: 'https://evil.example/b.tgz', integrity: 'sha512-y' },
    'node_modules/c': { resolved: 'https://registry.npmjs.org/c/-/c-1.0.0.tgz' },
    'node_modules/d': { link: true, resolved: 'packages/d' },
  } };
  assert.deepEqual(lockfileProblems(lock), ['node_modules/b: resolved from https://evil.example/b.tgz', 'node_modules/c: no integrity hash']);
});

test('added and changed dependencies across every dependency field', () => {
  const base = { dependencies: { a: '^1.0.0', b: '^2.0.0' }, devDependencies: { c: '1.0.0' } };
  const head = { dependencies: { a: '^1.0.0', b: '^2.1.0', d: '^1.0.0' }, devDependencies: { c: '1.0.0', e: '3.0.0' } };
  assert.deepEqual(dependencyChanges(base, head), { added: ['d', 'e'], changed: ['b'] });
  assert.deepEqual(dependencyChanges(null, { dependencies: { x: '1' } }), { added: ['x'], changed: [] });
});

// Task 963 AC15 (from the Task 939 review 1): the transitive versions a lockfile change brings in are aged too.
test('the lockfile versions a change brings in, transitive and nested ones included, each once', () => {
  const base = { packages: { '': { name: 'app' }, 'node_modules/ws': { version: '8.20.1' }, 'node_modules/a': { version: '1.0.0' } } };
  const head = { packages: {
    '': { name: 'app' },
    'node_modules/ws': { version: '8.20.1' },
    'node_modules/storybook/node_modules/ws': { version: '8.22.2' },
    'node_modules/x/node_modules/ws': { version: '8.22.2' },
    'node_modules/a': { version: '1.1.0' },
    'node_modules/alias': { name: 'real-name', version: '2.0.0' },
    'node_modules/linked': { link: true, resolved: 'packages/linked' },
  } };
  assert.deepEqual(newLockfileVersions(base, head), [
    { name: 'a', version: '1.1.0' }, { name: 'real-name', version: '2.0.0' }, { name: 'ws', version: '8.22.2' },
  ]);
  assert.deepEqual(newLockfileVersions(head, head), []);
});

test('a version younger than 14 days is refused unless package.json overrides pin it exactly', () => {
  const now = Date.parse('2026-11-08T18:00:00Z');
  const times = { ws: { '8.22.2': '2026-11-08T14:55:20Z', '8.22.0': '2026-09-26T00:00:00Z' }, semver: { '7.8.6': '2026-11-02T17:05:43Z' } };
  const timesOf = (name) => times[name] ?? null;
  const young = youngLockfileVersions([{ name: 'ws', version: '8.22.2' }, { name: 'ws', version: '8.22.0' }, { name: 'semver', version: '7.8.6' }], timesOf, {}, now);
  assert.equal(young.length, 2);
  assert.ok(young[0].startsWith('ws@8.22.2 was released 0 day(s) ago (< 14)'), young[0]);
  assert.ok(young[1].startsWith('semver@7.8.6 was released 6 day(s) ago'), young[1]);
  assert.deepEqual(youngLockfileVersions([{ name: 'semver', version: '7.8.6' }], timesOf, { semver: '7.8.6' }, now), []);
  assert.equal(youngLockfileVersions([{ name: 'semver', version: '7.8.6' }], timesOf, { semver: '^7.8.6' }, now).length, 1);
  assert.deepEqual(youngLockfileVersions([{ name: 'ghost', version: '1.0.0' }], timesOf, {}, now), ['ghost@1.0.0: no release time on npm']);
});

test('only an npm package name reaches npm view (a crafted lockfile name is never passed to a shell)', () => {
  for (const ok of ['ws', '@storybook/nextjs-vite', '@napi-rs/wasm-runtime', 'is-core-module', 'lodash.merge']) assert.equal(isNpmName(ok), true, ok);
  for (const bad of ['ws & calc', 'a|b', '$(id)', '`id`', 'a;b', '../x', '@scope/../x', '', ' ws', 'a\nb', null]) assert.equal(isNpmName(bad), false, String(bad));
});

// Checklists A9 and A10 (owner, 2026-12-13: "all the rules for all models must be covered by tests (gates)").
test('A9: a change that weakens a check is found: tests, assertions, suppressions, gate rules, CI steps, permissions, allowlists', () => {
  const node = "test('a', () => { assert.equal(1, 1); assert.ok(true); });\n";
  assert.deepEqual(checkWeakenings('scripts/x.test.mjs', node, node), []);
  assert.deepEqual(checkWeakenings('scripts/x.test.mjs', node, "test('a', () => { assert.equal(1, 1); });\n"), ['assertions 2 → 1'], 'node:test assert counts');
  assert.deepEqual(checkWeakenings('scripts/x.test.mjs', node, ''), ['test cases 1 → 0', 'assertions 2 → 0'], 'a deleted test file');
  assert.deepEqual(checkWeakenings('src/a.ts', 'const a = 1\n', '// eslint-disable-next-line no-console -- x\nconst a = 1\n'), ['lint, type or coverage suppressions 0 → 1']);
  assert.deepEqual(checkWeakenings('src/a.ts', 'const a = 1\n', '// @ts-expect-error x\nconst a = 1\n'), ['lint, type or coverage suppressions 0 → 1']);
  assert.deepEqual(checkWeakenings('scripts/quality/check-files.mjs', "out.push(finding('secret', m)); out.push(finding('russian', m));", "out.push(finding('russian', m));"), ['gate rule ids no longer reported: secret']);
  assert.deepEqual(checkWeakenings('scripts/quality/check-files.mjs', "finding('a', m)", "finding('a', m); finding('b', m)"), [], 'a new rule');
  const wf = 'jobs:\n  a:\n    steps:\n      - name: one\n        run: x\n      - name: two\n        run: y\n';
  assert.deepEqual(checkWeakenings('.github/workflows/ci.yml', wf, wf.replace('      - name: two\n        run: y\n', '')), ['workflow steps 2 → 1']);
  assert.deepEqual(checkWeakenings('.github/workflows/ci.yml', wf, wf.replace('run: y', 'run: y\n        continue-on-error: true')), ['steps that cannot fail or never run 0 → 1']);
  assert.deepEqual(checkWeakenings('.github/workflows/ci.yml', wf, wf.replace('run: y', 'run: y\n        if: ${{ false }}')), ['steps that cannot fail or never run 0 → 1']);
  const s = (deny, ask, hooks) => JSON.stringify({ permissions: { deny, ask }, hooks: { Stop: [{ hooks: hooks.map((command) => ({ type: 'command', command })) }] } });
  assert.deepEqual(checkWeakenings('.claude/settings.json', s(['a', 'b'], ['c'], ['x']), s(['a'], [], [])), ['permissions.deny 2 → 1', 'permissions.ask 1 → 0', 'hook commands 1 → 0']);
  assert.deepEqual(checkWeakenings('.claude/settings.json', s(['a'], [], ['x']), s(['a', 'b'], [], ['x', 'y'])), [], 'more denials');
  assert.deepEqual(checkWeakenings('.gitleaksignore', '# x\na:1\n', 'a:1\nb:2\n'), ['secret-scan ignores 1 → 2']);
  assert.deepEqual(checkWeakenings('scripts/mojibake-allowlist.json', '["a"]', '["a","b"]'), ['the mojibake allowlist grew']);
  assert.deepEqual(checkWeakenings('docs/x.md', 'a', ''), [], 'a document is no check');
  // Code only, read by the TypeScript parser: a test written as data is no test; a commented-out test is gone.
  const two = "test('a', () => { assert.ok(1); });\ntest('b', () => { assert.ok(2); });\n";
  assert.deepEqual(checkWeakenings('scripts/x.test.mjs', two, two.replace("test('b'", "// test('b'")), ['test cases 2 → 1', 'assertions 2 → 1']);
  assert.deepEqual(checkWeakenings('scripts/x.test.mjs', two, `${two}const fixture = "it.skip('x', () => {}); // eslint-disable-line";\nconst re = /test\\.only\\(/;\n`), [], 'skip, only and a suppression inside a string or a regular expression');
  assert.deepEqual(checkWeakenings('src/a.tsx', 'export const A = () => <p>x</p>\n', 'export const A = () => <p>eslint-disable it.skip(</p>\n'), [], 'JSX text');
  assert.deepEqual(controlWeakenings('src/modules/a.ts', 'await verifyTurnstile(t)\n', '// await verifyTurnstile(t)\nconst s = "verifyTurnstile(t)"\n'), ['CAPTCHA checks 1 → 0'], 'a call commented out or left as a string');
  assert.equal(mayWeaken('docs/x.md'), false);
  for (const p of ['src/a.ts', 'scripts/x.test.mjs', 'supabase/migrations/1.sql', '.github/workflows/ci.yml', '.claude/settings.json', '.gitleaksignore', '.githooks/pre-commit']) assert.equal(mayWeaken(p), true, p);
});

test('A10: a change that switches off a security control is found: CAPTCHA, rate limits, security headers, RLS', () => {
  const action = 'const ok = await verifyTurnstile(token)\nif (await isRateLimited(ip)) return\n';
  assert.deepEqual(controlWeakenings('src/modules/a.ts', action, action), []);
  assert.deepEqual(controlWeakenings('src/modules/a.ts', action, 'if (await isRateLimited(ip)) return\n'), ['CAPTCHA checks 1 → 0']);
  assert.deepEqual(controlWeakenings('src/modules/a.ts', action, 'const ok = await verifyTurnstile(token)\n'), ['rate-limit checks 1 → 0']);
  assert.deepEqual(controlWeakenings('src/modules/a.ts', 'await signUpWithCaptcha(x)', 'await signUp(x)'), ['CAPTCHA checks 1 → 0']);
  assert.deepEqual(controlWeakenings('src/modules/__tests__/a.test.ts', action, ''), [], 'a test is not product code');
  const h = "{ key: 'X-Frame-Options', value: 'DENY' },\n{ key: 'Content-Security-Policy', value: CSP },\n";
  assert.deepEqual(controlWeakenings('src/lib/security/headers.ts', h, h.split('\n')[0]), ['security headers gone: Content-Security-Policy']);
  const sql = 'alter table t enable row level security;\ncreate policy "own rows" on t using (auth.uid() = user_id);\n';
  assert.deepEqual(controlWeakenings('supabase/migrations/2.sql', '', 'drop policy if exists "own rows" on t;\ncreate policy "own rows" on t using (auth.uid() = user_id);\n'), [], 'a policy dropped and created again');
  assert.deepEqual(controlWeakenings('supabase/migrations/2.sql', '', 'drop policy "own rows" on t;\n'), ['policies dropped and not created again: own rows']);
  assert.deepEqual(controlWeakenings('supabase/migrations/2.sql', '', 'alter table t disable row level security;\n'), ['row level security disabled 0 → 1']);
  assert.deepEqual(controlWeakenings('supabase/migrations/2.sql', '', 'alter table t no force row level security;\n'), ['row level security no longer forced 0 → 1']);
  assert.deepEqual(controlWeakenings('supabase/migrations/1.sql', sql, sql.replace('auth.uid() = user_id', 'true')), ['policies that let every row through 0 → 1']);
  assert.deepEqual(controlWeakenings('supabase/migrations/2.sql', '', '-- drop policy "own rows" on t;\n/* disable row level security */\nselect 1;\n'), [], 'comments are no SQL');
});
