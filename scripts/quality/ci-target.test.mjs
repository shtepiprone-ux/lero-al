// node --test scripts/quality/ci-target.test.mjs
// Task 1188 AC1 (O1188-7, O1188-8): CI's `authz` and `click-shield` jobs write synthetic rows only on the CI test
// project `lero-al-ci` (ref rwdmotuqwmflqrduulec); `ci-target.mjs` refuses every other project, production included.
// OWASP Database Security ("Configured with the minimum permissions required"), CI/CD Security, Secrets Management (no
// key value in any output line), OS Command Injection Defense (the script runs from an argument list, no shell).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ci-target.mjs');
const CI_REF = 'rwdmotuqwmflqrduulec';
const PRODUCTION_REF = 'bmxkzcxaojgmpgzawwtn';
const ANON = 'planted-anon-key-value-1188';
const SERVICE = 'planted-service-role-key-value-1188';

const ci = {
  SECURITY_TEST_TARGET: 'development',
  SECURITY_TEST_PROJECT_REF: CI_REF,
  NEXT_PUBLIC_SUPABASE_URL: `https://${CI_REF}.supabase.co`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE,
};

/** Runs the guard with exactly these variables (nothing inherited from the shell that runs the test). */
function run(env) {
  const defined = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
  const r = spawnSync(process.execPath, [SCRIPT], { env: defined, encoding: 'utf8' });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

test('[AC1] the CI test project lero-al-ci with its URL and both keys passes', () => {
  const r = run(ci);
  assert.equal(r.status, 0, r.output);
});

const refused = [
  ['the production ref with its own URL', { SECURITY_TEST_PROJECT_REF: PRODUCTION_REF, NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co` }, 'SECURITY_TEST_PROJECT_REF is not the CI test project lero-al-ci'],
  ['another 20-character ref with its own URL', { SECURITY_TEST_PROJECT_REF: 'abcdefghijklmnopqrst', NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' }, 'SECURITY_TEST_PROJECT_REF is not the CI test project lero-al-ci'],
  ['the CI ref with a URL of another host', { NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co` }, 'NEXT_PUBLIC_SUPABASE_URL is not the approved development project'],
  ['http:', { NEXT_PUBLIC_SUPABASE_URL: `http://${CI_REF}.supabase.co` }, 'NEXT_PUBLIC_SUPABASE_URL is not the approved development project'],
  ['credentials in the URL', { NEXT_PUBLIC_SUPABASE_URL: `https://user:pass@${CI_REF}.supabase.co` }, 'NEXT_PUBLIC_SUPABASE_URL is not the approved development project'],
  ['a URL that is not a URL', { NEXT_PUBLIC_SUPABASE_URL: 'not a url' }, 'NEXT_PUBLIC_SUPABASE_URL is missing or invalid'],
  ['a missing anon key', { NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined }, 'NEXT_PUBLIC_SUPABASE_ANON_KEY is missing'],
  ['a missing service-role key', { SUPABASE_SERVICE_ROLE_KEY: undefined }, 'SUPABASE_SERVICE_ROLE_KEY is missing'],
  ['a target other than development', { SECURITY_TEST_TARGET: 'production' }, 'SECURITY_TEST_TARGET=development and a 20-character SECURITY_TEST_PROJECT_REF are required'],
  ['the withdrawn local target (O1188-1)', { SECURITY_TEST_TARGET: 'local', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }, 'SECURITY_TEST_TARGET=development and a 20-character SECURITY_TEST_PROJECT_REF are required'],
];

for (const [name, change, message] of refused) {
  test(`[AC1] refused: ${name}`, () => {
    const r = run({ ...ci, ...change });
    assert.equal(r.status, 1, r.output);
    assert.ok(r.output.includes(`::error::${message}`), r.output);
  });
}

test('[AC1] no output line holds a planted key value', () => {
  const cases = [{}, ...refused.map(([, change]) => change)];
  for (const change of cases) {
    const r = run({ ...ci, ...change });
    assert.ok(!r.output.includes(ANON) && !r.output.includes(SERVICE), `a key value reached the output: ${JSON.stringify(Object.keys(change))}`);
  }
});
