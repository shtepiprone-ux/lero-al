// node --test scripts/quality/local-db-gates.test.mjs
// Task 1188 (O1188-1): the database gates of the removed CI jobs `authz` and `click-shield` run on the owner's PC against
// the local Docker Supabase stack, through `scripts/quality/local-db-gates.mjs`.
// - AC2: `ci-target.mjs` and the runner accept only http://127.0.0.1:54321 under SECURITY_TEST_TARGET=local and refuse
//   the same URLs (exit 1, the reason without the URL's credentials); the runner's steps are the removed steps, in order.
// - AC3: with planted key values in a stubbed `supabase status`, no line of the runner's output holds one.
// - O1188 (owner, 2026-12-09, "Clear the names"): every name `.env.local` defines reaches each step empty unless the
//   process environment or the step sets it, so `next build` and `next start` see what they saw in CI (no `.env.local`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GLOBAL_ENV, LOCAL_SUPABASE_URL, isLocalSupabaseUrl, planSteps, runGates } from './local-db-gates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PLANTED = { anon: 'plantedAnon1188', service: 'plantedService1188', jwt: 'plantedJwt1188', db: 'plantedDbPw1188', url: 'plantedUrlPw1188', file: 'plantedFileTok1188' };
const REFUSED = [
  'https://127.0.0.1:54321',
  'http://localhost:54321',
  'http://127.0.0.1:54322',
  `http://a:${PLANTED.url}@127.0.0.1:54321`,
  'http://127.0.0.1:54321/x',
  'https://abcdefghijklmnopqrst.supabase.co',
];
const SUPABASE_NAMES = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const SITE = 'http://127.0.0.1:3000';

/** The `supabase status -o json` text of the local stack, with planted values in every secret field. */
function statusText(apiUrl = LOCAL_SUPABASE_URL) {
  return JSON.stringify({
    API_URL: apiUrl,
    ANON_KEY: PLANTED.anon,
    SERVICE_ROLE_KEY: PLANTED.service,
    JWT_SECRET: PLANTED.jwt,
    SECRET_KEY: PLANTED.jwt,
    DB_URL: `postgresql://postgres:${PLANTED.db}@127.0.0.1:54322/postgres`,
  });
}

/** Runs the runner with stubs; `codes` maps a step index to its exit code (0 otherwise). */
async function stubbedRun({ apiUrl, codes = {}, envFile = null, baseEnv = { PATH: 'synthetic-path' }, busy = [], serverUp = true } = {}) {
  const lines = [];
  const calls = [];
  const folder = mkdtempSync(path.join(tmpdir(), 'task1188-gates-'));
  if (envFile !== null) writeFileSync(path.join(folder, '.env.local'), envFile);
  try {
    const code = await runGates({
      root: folder,
      tmp: path.join(folder, 'run'),
      baseEnv,
      out: (line) => lines.push(line),
      readStatus: () => statusText(apiUrl),
      busyPorts: async () => busy,
      waitFor: async () => serverUp,
      run: async (step, env, index) => { calls.push({ step, env, index }); return codes[index] ?? 0; },
      start: async (step, env, index) => { calls.push({ step, env, index }); return { stop: async () => calls.push({ stopped: index }) }; },
    });
    return { code, lines, calls };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const holdsPlanted = (text) => Object.values(PLANTED).some((value) => String(text).includes(value));

// The steps of `.github/workflows/ci.yml` at 7abd3dfe4 that this runner replaces, in the order the kickoff's Scope names:
// `authz` :165, :171, :178; `click-shield` :580, :588, :591, :599, the wait :601, :612, :616, :626, :639, and the
// clean-up `if: always()` :188 and :658. Each row: the command, whether the Supabase variables reach it, its own env.
const REMOVED = [
  ['node scripts/quality/ci-target.mjs', true, {}],
  ['npm run build', true, { NEXT_PUBLIC_SENTRY_DSN: 'http://synthetic@127.0.0.1:8969/1' }],
  ['npm run test:security-integration', true, { SYNTHETIC_RUN_LOG: '<tmp>/synthetic-runs.txt' }],
  ['npm run check:click-shield:verify', false, {}],
  ['npm run check:css-vars', false, {}],
  ['node scripts/check-browser-secrets.mjs --receive <tmp>/telemetry.ndjson', false, {}],
  ['npm start', true, { SENTRY_SPOTLIGHT: 'http://127.0.0.1:8969/stream' }],
  [`wait ${SITE}/`, false, {}],
  ['node --test scripts/quality/robots-sitemap-live.test.mjs', false, { BASE_URL: SITE, ROBOTS_LIVE_REQUIRED: '1' }],
  ['npm run check:click-shield', false, { BASE_URL: SITE }],
  ['node scripts/check-signed-in-pages.mjs', true, { BASE_URL: SITE, SYNTHETIC_RUN_LOG: '<tmp>/synthetic-runs.txt' }],
  ['node scripts/check-browser-secrets.mjs', true, { BASE_URL: SITE, SYNTHETIC_RUN_LOG: '<tmp>/synthetic-runs.txt', SERVER_LOG: '<tmp>/server.log', TELEMETRY_CAPTURE: '<tmp>/telemetry.ndjson' }],
  ['node scripts/sweep-synthetic.mjs', true, { SYNTHETIC_RUN_LOG: '<tmp>/synthetic-runs.txt' }],
];

test('AC2: only http://127.0.0.1:54321 is the local stack', () => {
  assert.equal(LOCAL_SUPABASE_URL, 'http://127.0.0.1:54321');
  assert.equal(isLocalSupabaseUrl(LOCAL_SUPABASE_URL), true);
  for (const url of REFUSED) assert.equal(isLocalSupabaseUrl(url), false, url);
});

test('AC2: ci-target.mjs accepts the local stack and refuses the same URLs, without the credentials', () => {
  const run = (url) => {
    const env = { ...process.env, SECURITY_TEST_TARGET: 'local', NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic', SUPABASE_SERVICE_ROLE_KEY: 'synthetic' };
    delete env.SECURITY_TEST_PROJECT_REF;
    return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'quality', 'ci-target.mjs')], { env, encoding: 'utf8', windowsHide: true });
  };
  assert.equal(run(LOCAL_SUPABASE_URL).status, 0, 'the local stack');
  for (const url of REFUSED) {
    const result = run(url);
    assert.equal(result.status, 1, url);
    assert.match(result.stderr, /not the local Supabase stack/, url);
    assert.ok(!holdsPlanted(result.stdout + result.stderr), `${url}: the output holds no credential`);
  }
});

test('AC2: the runner refuses the same URLs before any step, without the credentials', async () => {
  for (const url of REFUSED) {
    const { code, lines, calls } = await stubbedRun({ apiUrl: url });
    assert.equal(code, 1, url);
    assert.equal(calls.length, 0, `${url}: no step ran`);
    assert.match(lines.join('\n'), /refused/, url);
    assert.ok(!holdsPlanted(lines.join('\n')), `${url}: the output holds no credential`);
  }
});

test('AC2: the steps are the removed steps of authz and click-shield, in order, with their environment', () => {
  const tmp = path.join('T', 'run');
  const steps = planSteps(tmp);
  const shown = (value) => String(value).split(tmp).join('<tmp>').replaceAll('\\', '/');
  assert.deepEqual(
    steps.map((s) => [shown(s.wait ? `wait ${s.wait}` : `${s.cmd} ${s.args.join(' ')}`), Boolean(s.supabase), Object.fromEntries(Object.entries(s.env ?? {}).map(([k, v]) => [k, shown(v)]))]),
    REMOVED,
  );
  assert.deepEqual(steps.filter((s) => s.background).map((s) => s.name), ['Telemetry receiver on loopback', 'Start the production server']);
  assert.deepEqual(steps.filter((s) => s.always).map((s) => s.name), ['Synthetic test data of this run is removed']);
  assert.deepEqual(GLOBAL_ENV, { SECURITY_TEST_TARGET: 'local', CLICK_SHIELD_CI_FIXTURE: '1', NEXT_PUBLIC_SITE_URL: SITE, TURNSTILE_SECRET_KEY: '' });
});

test('AC2: the runner starts programs with an argument list, never a shell string', () => {
  const source = readFileSync(path.join(ROOT, 'scripts', 'quality', 'local-db-gates.mjs'), 'utf8');
  assert.doesNotMatch(source, /shell\s*:\s*true/);
  // spawn and spawnSync only: no exec, execSync or execFile, which take or allow a shell command line
  assert.match(source, /^import \{ spawn, spawnSync \} from 'node:child_process';$/m);
  assert.equal(source.split('child_process').length, 2, 'child_process is imported once');
});

test('AC3: no line of the output holds a planted value; the keys reach the Supabase steps only', async () => {
  const { code, lines, calls } = await stubbedRun();
  assert.equal(code, 0);
  assert.ok(!holdsPlanted(lines.join('\n')), lines.join('\n'));
  const steps = planSteps('T');
  assert.equal(lines.filter((l) => /^local-db-gates: \d+\/\d+ .*(: exit \d+|: started)$/.test(l)).length, steps.length, 'one line per step');
  assert.equal(lines.at(-1), 'local-db-gates: exit 0');
  for (const { step, env } of calls.filter((c) => c.step)) {
    for (const name of SUPABASE_NAMES) {
      if (step.supabase) assert.ok(env[name], `${step.name}: ${name} set`);
      else assert.ok(!env[name], `${step.name}: ${name} not set`);
    }
    if (step.supabase) {
      assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, LOCAL_SUPABASE_URL);
      assert.equal(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, PLANTED.anon);
      assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, PLANTED.service);
    }
    assert.ok(!JSON.stringify(env).includes(PLANTED.jwt), `${step.name}: no other status value reaches the step`);
    for (const [name, value] of Object.entries(GLOBAL_ENV)) assert.equal(env[name], value, `${step.name}: ${name}`);
  }
  assert.equal(calls.filter((c) => 'stopped' in c).length, 2, 'the server and the receiver are stopped');
});

test('AC3: a failed step stops the rest, the clean-up still runs, exit 1, and no line holds a value', async () => {
  const { code, lines, calls } = await stubbedRun({ codes: { 2: 1 } });
  assert.equal(code, 1);
  assert.ok(!holdsPlanted(lines.join('\n')));
  const ran = calls.filter((c) => c.step).map((c) => c.step.name);
  assert.deepEqual(ran, planSteps('T').filter((s, i) => i <= 2 || s.always).map((s) => s.name));
  assert.match(lines.find((l) => l.includes(' 3/')), / exit 1$/);
  assert.ok(lines.some((l) => /skipped/.test(l)));
  assert.equal(lines.at(-1), 'local-db-gates: exit 1');
});

test('the server that does not answer fails its wait step; a busy port refuses the run before any step', async () => {
  const down = await stubbedRun({ serverUp: false });
  assert.equal(down.code, 1);
  assert.match(down.lines.find((l) => l.includes('Wait for the server')), / exit 1$/);
  assert.equal(down.calls.filter((c) => 'stopped' in c).length, 2, 'the started processes are stopped');
  const busy = await stubbedRun({ busy: [3000] });
  assert.equal(busy.code, 1);
  assert.equal(busy.calls.length, 0);
  assert.match(busy.lines.join('\n'), /3000/);
});

test('O1188: every name of .env.local reaches the steps empty unless the process or the step sets it; no value is printed', async () => {
  const envFile = [
    `SENTRY_AUTH_TOKEN=${PLANTED.file}`,
    `export RESEND_API_KEY="${PLANTED.file}"`,
    `NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co`,
    `SUPABASE_SERVICE_ROLE_KEY=${PLANTED.file}`,
    `KEPT_FROM_SHELL=${PLANTED.file}`,
    '# COMMENTED=1',
    '',
  ].join('\r\n');
  const baseEnv = { PATH: 'synthetic-path', KEPT_FROM_SHELL: 'shell-value', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'shell-hosted-anon' };
  const { code, lines, calls } = await stubbedRun({ envFile, baseEnv });
  assert.equal(code, 0);
  assert.ok(!holdsPlanted(lines.join('\n')));
  for (const { step, env } of calls.filter((c) => c.step)) {
    assert.equal(env.SENTRY_AUTH_TOKEN, '', `${step.name}: SENTRY_AUTH_TOKEN`);
    assert.equal(env.RESEND_API_KEY, '', `${step.name}: RESEND_API_KEY`);
    assert.equal(env.KEPT_FROM_SHELL, 'shell-value', `${step.name}: a name the shell sets keeps its value`);
    assert.equal('COMMENTED' in env, false);
    assert.equal(env.PATH, 'synthetic-path');
    assert.ok(!JSON.stringify(env).includes(PLANTED.file), `${step.name}: no value of the file`);
    if (step.supabase) assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, LOCAL_SUPABASE_URL);
    else assert.ok(!env.NEXT_PUBLIC_SUPABASE_URL && !env.NEXT_PUBLIC_SUPABASE_ANON_KEY, `${step.name}: no hosted Supabase value`);
  }
});
