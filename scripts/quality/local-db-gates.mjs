#!/usr/bin/env node
// The database gates on the owner's PC (Task 1188, O1188-1, owner 2026-12-09: "Local run (Recommended)"). The CI jobs
// `authz` and `click-shield` signed in synthetic users on the production project with a key stored in GitHub; their
// steps now run here, in their order, against the local Docker Supabase stack that `supabase start` builds from
// `supabase/migrations/`, with the CLI's local keys. The owner runs it before every push of a batch (checklist H1c):
//   supabase start; node scripts/quality/local-db-gates.mjs
// - The URL and keys come from `supabase status -o json` (API_URL, ANON_KEY, SERVICE_ROLE_KEY) into the child
//   environment of the steps that read them in CI, and nowhere else; any URL but http://127.0.0.1:54321 is refused.
// - O1188 (owner, 2026-12-09, "Clear the names"): Next.js loads `.env.local` for every name the process does not set,
//   and CI had none; every name it defines reaches each step empty, unless the shell or the step sets it. Only the
//   names are read; no value of the file is kept.
// - Each step's output goes to its log file in a new temporary folder; this script prints one line per step with its
//   exit code, never a value. A failure skips the later steps but the clean-up, stops the server and the receiver,
//   and exits 1. OWASP OS Command Injection Defense: fixed programs, argument lists, no shell.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LOCAL_SUPABASE_URL = 'http://127.0.0.1:54321';
const SITE = 'http://127.0.0.1:3000';
const PORTS = [3000, 8969];
const SUPABASE_NAMES = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The job-level environment of the removed jobs, with the local target (`ci.yml` `click-shield` env; project-facts.md: TURNSTILE_SECRET_KEY empty). */
export const GLOBAL_ENV = Object.freeze({
  SECURITY_TEST_TARGET: 'local',
  CLICK_SHIELD_CI_FIXTURE: '1',
  NEXT_PUBLIC_SITE_URL: SITE,
  TURNSTILE_SECRET_KEY: '',
});

/** True only for http://127.0.0.1:54321 (`supabase/config.jsonc` api.port): no other scheme, host, port, credential, path, query or fragment. */
export function isLocalSupabaseUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { return false; }
  return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '54321' && !url.username && !url.password &&
    url.pathname === '/' && !url.search && !url.hash;
}

/** The local URL and keys from the text of `supabase status -o json`; the error names fields, never a value. */
export function readLocalStack(text) {
  let status;
  try { status = JSON.parse(String(text)); } catch { throw new Error('supabase status -o json did not print JSON (is the stack started?)'); }
  const missing = ['API_URL', 'ANON_KEY', 'SERVICE_ROLE_KEY'].filter((name) => typeof status?.[name] !== 'string' || !status[name]);
  if (missing.length) throw new Error(`supabase status -o json lacks ${missing.join(', ')}`);
  if (!isLocalSupabaseUrl(status.API_URL)) throw new Error(`API_URL is not the local Supabase stack ${LOCAL_SUPABASE_URL}`);
  return { url: LOCAL_SUPABASE_URL, anonKey: status.ANON_KEY, serviceKey: status.SERVICE_ROLE_KEY };
}

/** The names a dotenv file defines (`NAME=`, `export NAME=`); the values are not kept. */
export function envFileNames(text) {
  const names = [];
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match) names.push(match[1]);
  }
  return names;
}

/** The steps of `ci.yml` `authz` and `click-shield` at 7abd3dfe4, in the order of the kickoff's Scope; `supabase`: the step's env had the three keys. */
export function planSteps(tmp) {
  const runLog = path.join(tmp, 'synthetic-runs.txt');
  const capture = path.join(tmp, 'telemetry.ndjson');
  const serverLog = path.join(tmp, 'server.log');
  return [
    { name: 'Refuse anything but the local stack', cmd: 'node', args: ['scripts/quality/ci-target.mjs'], supabase: true },
    { name: 'Build', cmd: 'npm', args: ['run', 'build'], supabase: true, env: { NEXT_PUBLIC_SENTRY_DSN: 'http://synthetic@127.0.0.1:8969/1' } },
    { name: 'Anonymous, other-user, wrong-role and cross-owner cases against real RLS', cmd: 'npm', args: ['run', 'test:security-integration'], supabase: true, env: { SYNTHETIC_RUN_LOG: runLog } },
    { name: 'The click-shield gate passes its self-test', cmd: 'npm', args: ['run', 'check:click-shield:verify'] },
    { name: 'CSS variables resolve', cmd: 'npm', args: ['run', 'check:css-vars'] },
    { name: 'Telemetry receiver on loopback', cmd: 'node', args: ['scripts/check-browser-secrets.mjs', '--receive', capture], background: true },
    { name: 'Start the production server', cmd: 'npm', args: ['start'], supabase: true, env: { SENTRY_SPOTLIGHT: 'http://127.0.0.1:8969/stream' }, background: true, log: serverLog },
    { name: 'Wait for the server', wait: `${SITE}/` },
    { name: 'Search engines read robots.txt and every sitemap file', cmd: 'node', args: ['--test', 'scripts/quality/robots-sitemap-live.test.mjs'], env: { BASE_URL: SITE, ROBOTS_LIVE_REQUIRED: '1' } },
    { name: 'Real interactions are not blocked by overlays', cmd: 'npm', args: ['run', 'check:click-shield'], env: { BASE_URL: SITE } },
    { name: 'Signed-in pages of every role are walked on the build', cmd: 'node', args: ['scripts/check-signed-in-pages.mjs'], supabase: true, env: { BASE_URL: SITE, SYNTHETIC_RUN_LOG: runLog } },
    { name: 'Secrets of the token pages leave by no browser channel', cmd: 'node', args: ['scripts/check-browser-secrets.mjs'], supabase: true, env: { BASE_URL: SITE, SYNTHETIC_RUN_LOG: runLog, SERVER_LOG: serverLog, TELEMETRY_CAPTURE: capture } },
    { name: 'Synthetic test data of this run is removed', cmd: 'node', args: ['scripts/sweep-synthetic.mjs'], supabase: true, env: { SYNTHETIC_RUN_LOG: runLog }, always: true },
  ];
}

/** The environment of one step: the shell's (without the Supabase names), the `.env.local` names emptied, the job's, the step's, and the keys only where CI gave them. */
function stepEnv(base, cleared, step, stack) {
  return {
    ...base,
    ...cleared,
    ...GLOBAL_ENV,
    ...(step.env ?? {}),
    ...(step.supabase ? { NEXT_PUBLIC_SUPABASE_URL: stack.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.anonKey, SUPABASE_SERVICE_ROLE_KEY: stack.serviceKey } : {}),
  };
}

/** `node` is this Node; `npm` is its npm-cli.js, so no `.cmd` shim and no shell is needed on Windows. */
function program(step) {
  if (step.cmd === 'node') return [process.execPath, step.args];
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter((file) => file && /npm-cli\.js$/.test(file) && existsSync(file));
  if (!candidates.length) throw new Error('npm-cli.js was not found next to this Node');
  return [process.execPath, [candidates[0], ...step.args]];
}

function spawnStep(step, env, log, detached) {
  const [file, args] = program(step);
  const out = createWriteStream(log, { flags: 'a' });
  const child = spawn(file, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached });
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  return child;
}

const logFile = (tmp, index) => path.join(tmp, `step-${String(index + 1).padStart(2, '0')}.log`);

const defaults = {
  readStatus() {
    const result = spawnSync('supabase', ['status', '-o', 'json'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(`supabase status -o json exited ${result.status ?? 'without a code'} (start the stack with supabase start)`);
    return result.stdout;
  },
  async busyPorts(ports) {
    const open = (port) => new Promise((resolve) => {
      const socket = connect({ host: '127.0.0.1', port });
      socket.setTimeout(1000);
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
      socket.once('error', () => resolve(false));
    });
    const busy = [];
    for (const port of ports) if (await open(port)) busy.push(port);
    return busy;
  },
  async waitFor(url) {
    for (let i = 0; i < 30; i += 1) {
      try { if ((await fetch(url, { signal: AbortSignal.timeout(5000) })).ok) return true; } catch { /* not up yet */ }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return false;
  },
  run(step, env, index, tmp) {
    return new Promise((resolve) => {
      const child = spawnStep(step, env, logFile(tmp, index), false);
      child.once('error', () => resolve(1));
      child.once('close', (code) => resolve(code ?? 1));
    });
  },
  async start(step, env, index, tmp) {
    const child = spawnStep(step, env, step.log ?? logFile(tmp, index), process.platform !== 'win32');
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    return {
      async stop() {
        if (child.exitCode !== null) return;
        // the server runs `next start` under npm: the whole process tree goes
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } }
      },
    };
  },
};

/** Runs the gates; every dependency can be replaced (the tests stub `supabase status` and the steps). Returns the exit code. */
export async function runGates(options = {}) {
  const deps = { ...defaults, ...options };
  const out = deps.out ?? ((line) => console.log(line));
  const root = deps.root ?? ROOT;
  let stack;
  try { stack = readLocalStack(deps.readStatus()); } catch (error) {
    out(`local-db-gates: refused: ${error.message}`);
    out('local-db-gates: exit 1');
    return 1;
  }
  const busy = await deps.busyPorts(PORTS);
  if (busy.length) {
    out(`local-db-gates: refused: port ${busy.join(' and ')} on 127.0.0.1 is in use (stop the dev server or an earlier run first)`);
    out('local-db-gates: exit 1');
    return 1;
  }
  const tmp = deps.tmp ?? mkdtempSync(path.join(tmpdir(), 'local-db-gates-'));
  mkdirSync(tmp, { recursive: true });
  const base = { ...(deps.baseEnv ?? process.env) };
  for (const name of SUPABASE_NAMES) delete base[name];
  const envFile = path.join(root, '.env.local');
  const names = existsSync(envFile) ? envFileNames(readFileSync(envFile, 'utf8')) : [];
  const cleared = Object.fromEntries(names.filter((name) => !(name in base)).map((name) => [name, '']));

  const steps = planSteps(tmp);
  out(`local-db-gates: ${steps.length} steps on ${LOCAL_SUPABASE_URL}; logs in ${tmp}`);
  let failed = false;
  const started = [];
  for (const [index, step] of steps.entries()) {
    const label = `local-db-gates: ${index + 1}/${steps.length} ${step.name}`;
    if (failed && !step.always) { out(`${label}: skipped (an earlier step failed)`); continue; }
    if (step.wait) {
      const up = await deps.waitFor(step.wait);
      out(`${label}: exit ${up ? 0 : 1}`);
      if (!up) failed = true;
      continue;
    }
    const env = stepEnv(base, cleared, step, stack);
    if (step.background) {
      try {
        started.push(await deps.start(step, env, index, tmp));
        out(`${label}: started`);
      } catch {
        out(`${label}: exit 1`);
        failed = true;
      }
      continue;
    }
    let code;
    try { code = await deps.run(step, env, index, tmp); } catch { code = 1; }
    out(`${label}: exit ${code}`);
    if (code !== 0) failed = true;
  }
  for (const handle of started.reverse()) await handle.stop();
  out('local-db-gates: the server and the receiver are stopped');
  out(`local-db-gates: exit ${failed ? 1 : 0}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runGates();
}
