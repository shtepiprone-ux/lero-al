// node --test scripts/quality/harden-runner-policy.test.mjs
// Task 1190 (O1188-9, owner 2026-12-09): every job of ci.yml runs Harden-Runner in `block` with the hosts its green runs
// reached, so a compromised dependency or action cannot send the job's secrets (the `security-ci` keys of `lero-al-ci`,
// `GITHUB_TOKEN`) to any other host. OWASP GitHub Actions Security: "to monitor and restrict egress traffic from
// GitHub-hosted runners to prevent secret exfiltration"; Software Supply Chain Security: "Use DLP and other tools and
// techniques to detect and prevent exfiltration."
// - AC1: the Harden-Runner step at the pin, first in every job, `egress-policy: block`, a non-empty `allowed-endpoints`,
//   each entry `host:port`.
// - AC2: no excluded host (choice 1 of the kickoff: production Sentry, Next.js and Storybook telemetry), and no wildcard
//   but the three of choice 2.
// - AC3: planted cases: a job without the step, in `audit`, with an empty list, and the AC1 and AC2 refusals.
// - AC5 (Revision 3, Review 4 F4): the step right after Harden-Runner fails the job unless the block is in force: the
//   agent wrote `Initialized` and never `Reverted changes`, an allowed host answers and example.org (in no list) does not.
// - Revision 5 R7 (Review 7 F6, F7): that step stops the time service; the workflow turns Next.js and Storybook telemetry
//   off; every job ends on "No refused connection" (AC6); every chromium.launch CI runs passes --disable-quic; the
//   Sentry configurations send nothing from GitHub Actions.
// - Revision 7 R4 (Review 10 F10): the `required` job's shell form, run with bash on planted agent logs: a drop of
//   exactly the time service 169.254.169.123 passes, a drop of 169.254.169.254 fails.
// - Revision 8 R4 (Review 12 F12): that shell form passes a no-lookup drop before the canary refusal and fails a drop
//   after it, a looked-up address, a log without the canary and an empty log.
// - Task 1231 (run 50462460575): every job but `required` ends on `--agent-log … --run-check-follows`; `required` has a
//   checkout and runs `--run-jobs "$RUN_ID" --agent-log …` with `actions: read` and `contents: read`, so the shell form is
//   gone and every case of its two tests runs through the run form (`runJobsVerdict`, the own agent log as `required`'s).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { runJobsVerdict } from './harden-runner-drops.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ci = yaml.load(readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));

// v2.24.0 (Revision 3, Review 4 F3: v2.22.2 refused allowed hosts; the owner, 2026-12-10, "v2.24.0 as a security update").
export const PIN = 'step-security/harden-runner@a0aec960f8e7f7f2a0335a089fb53d28a4bedeab';
// Revision 3 R2: the second step of every job. The agent writes `Initialized` to agent.status once its rules are set
// (agent v0.18.2 `agent.go:325`) and `Reverted changes` to agent.log when it takes them away (`agent.go:479`); the
// allowed host is the one every job lists (results-receiver.actions.githubusercontent.com), so no list is widened.
export const BLOCK_STEP = 'Egress block in force';
export const BLOCK_CHECKS = [
  '[ "$(cat /home/agent/agent.status)" = "Initialized" ] || { echo "::error::Harden-Runner agent is not Initialized: egress is not blocked"; exit 1; }',
  'if [ ! -r /home/agent/agent.log ] || grep -q "Reverted changes" /home/agent/agent.log; then echo "::error::Harden-Runner reverted its changes or wrote no log: egress is not blocked"; exit 1; fi',
  // Run 52535456802 (owner, 2026-12-29): systemd-resolved asked the DNS server Azure gives the network link, 168.63.129.16, past the agent. It
  // sends a name under the link's own domain to the link's servers whatever the agent sets for all others (systemd-resolved.service(8), "Protocols
  // and Routing"), so the link keeps neither a server nor a domain (resolvectl(1), `dns` and `domain` with an empty argument) and the agent judges every lookup.
  'link=$(ip -4 route show default | grep -o "dev [^ ]*" | head -n 1 | cut -d " " -f 2); if [ -z "$link" ] || ! sudo resolvectl dns "$link" "" || ! sudo resolvectl domain "$link" ""; then echo "::error::the DNS server of the network link is not cleared: a lookup may pass the agent by"; exit 1; fi',
  'curl -sS -o /dev/null --max-time 15 https://results-receiver.actions.githubusercontent.com || { echo "::error::an allowed host does not answer"; exit 1; }',
  // Revision 5 R2 (Review 7 F6): the runner's time service sent NTP (UDP 123) the agent drops; which one runs is
  // UNKNOWN, so each candidate is stopped only when it is active. Revision 7 R3 (Review 10 F11): and snapd, which asked
  // api.snapcraft.io mid-job; its socket first, so a request to it does not start the service again.
  'for s in chrony chronyd systemd-timesyncd snapd.socket snapd.service; do if systemctl is-active --quiet "$s"; then sudo systemctl stop "$s"; fi; done',
  'if curl -sS -o /dev/null --max-time 10 https://example.org; then echo "::error::example.org answered: egress is not blocked"; exit 1; fi',
];
// Revision 5 R3 (Review 7 F6): Next.js and Storybook telemetry off in every job (the agent refused telemetry.nextjs.org
// and storybook.js.org): read by node_modules/next/dist/telemetry/storage.js and storybook's common-preset.js.
export const TELEMETRY_OFF = ['NEXT_TELEMETRY_DISABLED', 'STORYBOOK_DISABLE_TELEMETRY'];
// Revision 5 R6 (Review 7 F7): the last step of every job reads the job's own agent log and fails on a refused
// connection. Revision 6 R2 (Review 8 F8): and on
// the agent line `Reverted changes` (agent v0.18.2 `agent.go:479`), written when the agent takes its block away.
// Revision 7 R2 (Review 10 F10): a drop of exactly 169.254.169.123, the Amazon Time Sync Service, is left out.
// Task 1231: the job's step leaves a no-lookup drop after the canary refusal to `CI Required`, whose own step reads every
// job's agent log of the run (`--run-jobs`) and judges every drop with the rules of the whole-run check, its own included.
export const DROPS_STEP = 'No refused connection';
export const DROPS_RUN = 'node scripts/quality/harden-runner-drops.mjs --agent-log /home/agent/agent.log --run-check-follows';
export const DROPS_REQUIRED_RUN = 'node scripts/quality/harden-runner-drops.mjs --run-jobs "$RUN_ID" --agent-log /home/agent/agent.log';
export const REQUIRED_ENV = { RUN_ID: '${{ github.run_id }}', GH_TOKEN: '${{ github.token }}' };
export const REQUIRED_PERMISSIONS = { actions: 'read', contents: 'read' };
// Task 1231 Revision 1 (Review 1 F1): GitHub answers the download of a job's log with a redirect to the results storage, whose
// host name changes per run; the run form reads every log, so `required` lists the one wildcard the policy keeps for it.
export const REQUIRED_LOG_HOST = '*.blob.core.windows.net:443';
// Revision 5 R1 (Review 7 F6): Chromium's QUIC (UDP 443) is dropped by the agent; every launch CI runs turns it off.
export const LAUNCH_FILES = {
  'scripts/check-locale-leak.mjs': 1,
  'scripts/check-homepage-grid.mjs': 1,
  'scripts/check-card-track-monotonicity.mjs': 1,
  'scripts/check-click-shield.mjs': 2,
  'scripts/check-signed-in-pages.mjs': 1,
  'scripts/check-browser-secrets.mjs': 1,
};
// Revision 5 R4 (Review 7 F6): CI's built server sends no event to production Sentry; production keeps its DSN.
export const SENTRY_FILES = ['sentry.server.config.ts', 'sentry.edge.config.ts'];
const DSN_CI_OFF = /^ {2}dsn: process\.env\.GITHUB_ACTIONS === "true" \? undefined : "https:\/\/[0-9a-f]+@o4511243338973184\.ingest\.de\.sentry\.io\/[0-9]+",$/;
// Choice 1: seen in the audit, read by no test; the built server's errors must not reach production Sentry.
export const EXCLUDED = ['o4511243338973184.ingest.de.sentry.io', 'telemetry.nextjs.org', 'storybook.js.org'];
// Choice 2: the only wildcards, for hosts whose name changes per run (the results storage, the runner's own service,
// and, Revision 1, the regional Ubuntu mirror apt reads over HTTP).
export const WILDCARDS = ['*.blob.core.windows.net:443', '*.githubapp.com:443', '*.ec2.archive.ubuntu.com:80'];
// Revision 2: a runner reads the Ubuntu archive from either mirror, by the run, not by the job; a job lists both or none.
export const UBUNTU_MIRRORS = ['*.ec2.archive.ubuntu.com:80', 'azure.archive.ubuntu.com:80'];

// Task 1119 Revision 3 (O1119-5, owner 2026-12-31): `playwright install` downloads the browser. `cdn.playwright.dev` only
// redirects, Chrome to `storage.googleapis.com` and FFmpeg to the Microsoft host, so a job that installs the browser needs
// all three. `storage.googleapis.com` is a host anybody can hold a bucket on: no other job may reach any of them.
export const BROWSER_HOSTS = ['cdn.playwright.dev:443', 'playwright.download.prss.microsoft.com:443', 'storage.googleapis.com:443'];

const LABEL = /^[a-z0-9-]{1,63}$/;
const PORT = /^[1-9][0-9]{0,4}$/;

/** Why one `allowed-endpoints` entry is refused; null when it is accepted. */
export function entryProblem(entry) {
  if (entry.includes('*')) return WILDCARDS.includes(entry) ? null : `a wildcard other than ${WILDCARDS.join(' or ')}: ${entry}`;
  const at = entry.lastIndexOf(':');
  if (at < 0) return `not host:port: ${entry}`;
  const host = entry.slice(0, at);
  const port = entry.slice(at + 1);
  if (!PORT.test(port) || Number(port) > 65535) return `not host:port: ${entry}`;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return `not host:port: ${entry}`;
  if (EXCLUDED.includes(host)) return `an excluded host: ${entry}`;
  return null;
}

/** Every job of a workflow whose egress is not blocked to its own list; empty when every job holds. */
export function egressProblems(workflow, file = 'ci.yml') {
  const out = [];
  for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
    const name = `${file} ${id}`;
    const steps = job.steps ?? [];
    const at = steps.findIndex((s) => String(s.uses ?? '').startsWith('step-security/harden-runner@'));
    if (at < 0) { out.push(`${name}: no Harden-Runner step`); continue; }
    const step = steps[at];
    if (at !== 0) out.push(`${name}: Harden-Runner is step ${at + 1}, not the first, so the steps before it are not held`);
    if (step.uses !== PIN) out.push(`${name}: Harden-Runner is ${step.uses}, not the pin ${PIN}`);
    const policy = step.with?.['egress-policy'];
    if (policy !== 'block') out.push(`${name}: egress-policy is ${policy ?? '(not set)'}, not block`);
    const entries = String(step.with?.['allowed-endpoints'] ?? '').split(/\s+/).filter(Boolean);
    if (entries.length === 0) out.push(`${name}: allowed-endpoints is empty`);
    for (const entry of entries) {
      const problem = entryProblem(entry);
      if (problem) out.push(`${name}: ${problem}`);
    }
    const mirrors = UBUNTU_MIRRORS.filter((m) => entries.includes(m));
    if (mirrors.length === 1) out.push(`${name}: the Ubuntu archive only as ${mirrors[0]}; a run may read either of ${UBUNTU_MIRRORS.join(' and ')}`);
    out.push(...blockStepProblems(steps, at, name));
  }
  return out;
}

/**
 * Every job that installs the browser and lacks one of its hosts, and every other job that lists one (Task 1119 AC8). A
 * workflow in which no job installs a browser is a problem: the rule read nothing.
 */
export function browserHostProblems(workflow, file = 'ci.yml') {
  const out = [];
  let installs = 0;
  for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
    const steps = job.steps ?? [];
    const browser = steps.some((s) => String(s.run ?? '').includes('playwright install'));
    if (browser) installs += 1;
    const hardener = steps.find((s) => String(s.uses ?? '').startsWith('step-security/harden-runner@'));
    const entries = String(hardener?.with?.['allowed-endpoints'] ?? '').split(/\s+/).filter(Boolean);
    for (const host of BROWSER_HOSTS) {
      if (browser && !entries.includes(host)) out.push(`${file} ${id}: installs the browser, but allowed-endpoints lacks ${host}`);
      if (!browser && entries.includes(host)) out.push(`${file} ${id}: installs no browser, but allowed-endpoints holds ${host}`);
    }
  }
  if (!installs) out.push(`${file}: no job installs a browser, so the rule read nothing`);
  return out;
}

/** Why the step after Harden-Runner does not prove the block is in force (AC5); empty when it does. */
export function blockStepProblems(steps, at, name) {
  const next = steps[at + 1];
  if (next?.name !== BLOCK_STEP) {
    const later = steps.findIndex((s) => s.name === BLOCK_STEP);
    return [`${name}: "${BLOCK_STEP}" is ${later < 0 ? 'missing' : `step ${later + 1}`}, not right after Harden-Runner`];
  }
  const out = [];
  // an allowlist: `if` and `continue-on-error` let a failed step pass, `shell`, `env` and `working-directory` change what its lines do
  if (Object.keys(next).some((key) => key !== 'name' && key !== 'run')) out.push(`${name}: "${BLOCK_STEP}" has more than a name and a run, so it may not fail the job or run its lines as written`);
  const lines = String(next.run ?? '').split('\n').map((l) => l.trim());
  for (const check of BLOCK_CHECKS) if (!lines.includes(check)) out.push(`${name}: "${BLOCK_STEP}" lacks the check ${check}`);
  // Task 1276 Revision 1 (Review 1 F2): the step runs its checks, in this order, and nothing else: another command may look a name up before the link is cleared, or give the link a server again
  const commands = lines.filter((line) => line !== '' && !line.startsWith('#'));
  if (BLOCK_CHECKS.every((check) => commands.includes(check)) && commands.join('\n') !== BLOCK_CHECKS.join('\n')) out.push(`${name}: "${BLOCK_STEP}" does not run exactly its checks in their order, so a name may be looked up before the link is cleared`);
  return out;
}

/** Why the workflow does not turn Next.js and Storybook telemetry off for every job (Revision 5 R3); empty when it does. */
export function telemetryProblems(workflow, file = 'ci.yml') {
  return TELEMETRY_OFF.filter((v) => String(workflow?.env?.[v] ?? '') !== '1').map((v) => `${file}: the workflow env lacks ${v}: "1"`);
}

/** Every job whose last step does not fail it on a refused connection (Revision 5 R6, AC6); empty when every job holds. */
export function lastStepProblems(workflow, file = 'ci.yml') {
  const out = [];
  const ids = Object.keys(workflow?.jobs ?? {});
  for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
    const name = `${file} ${id}`;
    const steps = job.steps ?? [];
    const last = steps.at(-1);
    if (last?.name !== DROPS_STEP) { out.push(`${name}: the last step is not "${DROPS_STEP}"`); continue; }
    if (last.if !== 'always()') out.push(`${name}: "${DROPS_STEP}" lacks if: always(), so a failed step skips it`);
    if (last['continue-on-error'] !== undefined) out.push(`${name}: "${DROPS_STEP}" has continue-on-error, so it may not fail the job`);
    const checkout = steps.find((s) => String(s.uses ?? '').startsWith('actions/checkout@'));
    if (!checkout) out.push(`${name}: no checkout, so "${DROPS_STEP}" cannot run the script`);
    const lines = String(last.run ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    const want = id === 'required' ? DROPS_REQUIRED_RUN : DROPS_RUN;
    if (lines.length !== 1 || lines[0] !== want) out.push(`${name}: "${DROPS_STEP}" does not run ${want}`);
    if (id !== 'required') continue;
    // `required` reads the jobs and logs of the run with a read-only token and judges every job of the run.
    const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b).sort());
    if (!same(last.env, REQUIRED_ENV)) out.push(`${name}: "${DROPS_STEP}" env is not exactly ${JSON.stringify(REQUIRED_ENV)}`);
    if (!same(job.permissions, REQUIRED_PERMISSIONS)) out.push(`${name}: permissions are not exactly ${JSON.stringify(REQUIRED_PERMISSIONS)}`);
    const needs = [].concat(job.needs ?? []).sort().join(',');
    const others = ids.filter((other) => other !== id).sort().join(',');
    if (needs !== others) out.push(`${name}: needs [${needs}], not every other job [${others}]`);
    if (checkout && checkout.with?.['persist-credentials'] !== false) out.push(`${name}: the checkout persists the token`);
    const hardener = steps.find((s) => String(s.uses ?? '').startsWith('step-security/harden-runner@'));
    const listed = String(hardener?.with?.['allowed-endpoints'] ?? '').split(/\s+/).filter(Boolean);
    if (!listed.includes(REQUIRED_LOG_HOST)) out.push(`${name}: allowed-endpoints lacks ${REQUIRED_LOG_HOST}, where the log download of a job is redirected`);
  }
  return out;
}

/** The text of every `chromium.launch(...)` call of a source, from the name to its closing parenthesis. */
export function launchCalls(source) {
  const out = [];
  for (let at = source.indexOf('chromium.launch('); at >= 0; at = source.indexOf('chromium.launch(', at + 1)) {
    let depth = 0;
    let end = at + 'chromium.launch'.length;
    for (; end < source.length; end += 1) {
      if (source[end] === '(') depth += 1;
      else if (source[end] === ')' && --depth === 0) break;
    }
    out.push(source.slice(at, end + 1));
  }
  return out;
}

/** Why the launches of one file do not all turn QUIC off (Revision 5 R1); empty when they do. */
export function launchProblems(source, file, expected) {
  const calls = launchCalls(source);
  const out = [];
  if (calls.length !== expected) out.push(`${file}: ${calls.length} chromium.launch call(s), expected ${expected}`);
  for (const call of calls) if (!/args:\s*\[[^\]]*['"]--disable-quic['"]/.test(call)) out.push(`${file}: ${call.split('\n')[0]} lacks --disable-quic`);
  return out;
}

/** Why one Sentry configuration may send CI's events to production Sentry (Revision 5 R4); empty when it cannot. */
export function dsnProblems(source, file) {
  const lines = source.split(/\r?\n/).filter((l) => /^\s*dsn:/.test(l));
  if (lines.length !== 1) return [`${file}: ${lines.length} dsn lines, expected 1`];
  return DSN_CI_OFF.test(lines[0]) ? [] : [`${file}: the dsn is not off under GitHub Actions: ${lines[0].trim()}`];
}

test('every job of ci.yml blocks egress to its own allowed-endpoints (AC1, AC2)', () => {
  assert.ok(Object.keys(ci.jobs ?? {}).length >= 14, 'the jobs of ci.yml were read');
  assert.deepEqual(egressProblems(ci), []);
});

test('ci.yml turns telemetry off and every job ends on the refused-connection check (Revision 5 R3, R6, AC6)', () => {
  assert.deepEqual(telemetryProblems(ci), []);
  assert.deepEqual(lastStepProblems(ci), []);
});

test('every chromium.launch CI runs turns QUIC off, and no Sentry configuration reports from CI (Revision 5 R1, R4)', () => {
  for (const [file, expected] of Object.entries(LAUNCH_FILES)) {
    assert.deepEqual(launchProblems(readFileSync(path.join(ROOT, file), 'utf8'), file, expected), []);
  }
  for (const file of SENTRY_FILES) assert.deepEqual(dsnProblems(readFileSync(path.join(ROOT, file), 'utf8'), file), []);
});

test('planted: no telemetry variable, another last step, a launch without the switch, the production DSN in CI (Revision 5 R7)', () => {
  const env = { NEXT_TELEMETRY_DISABLED: '1', STORYBOOK_DISABLE_TELEMETRY: '1' };
  assert.deepEqual(telemetryProblems({ env }), []);
  for (const v of TELEMETRY_OFF) {
    const { [v]: _gone, ...rest } = env;
    assert.equal(telemetryProblems({ env: rest }).length, 1, `without ${v}`);
    assert.equal(telemetryProblems({ env: { ...env, [v]: '0' } }).length, 1, `${v} 0`);
  }
  assert.equal(telemetryProblems({}).length, 2, 'no env');

  const checkout = { uses: 'actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09' };
  const last = { name: DROPS_STEP, if: 'always()', run: `${DROPS_RUN}\n` };
  const one = (steps) => lastStepProblems({ jobs: { a: { steps } } });
  assert.deepEqual(one([checkout, { run: 'npm ci' }, last]), []);
  assert.equal(one([checkout, last, { run: 'npm ci' }]).length, 1, 'another last step');
  assert.equal(one([checkout, { run: 'npm ci' }]).length, 1, 'no such step');
  assert.equal(one([checkout, { ...last, if: undefined }]).length, 1, 'no if: always()');
  assert.equal(one([checkout, { ...last, if: 'success()' }]).length, 1, 'if: success()');
  assert.equal(one([checkout, { ...last, 'continue-on-error': true }]).length, 1, 'continue-on-error');
  assert.equal(one([checkout, { ...last, run: 'node scripts/quality/harden-runner-drops.mjs 1' }]).length, 1, 'not --agent-log');
  assert.equal(one([checkout, { ...last, run: `${DROPS_RUN} || true` }]).length, 1, 'a swallowed exit code');
  assert.equal(one([checkout, { ...last, run: 'node scripts/quality/harden-runner-drops.mjs --agent-log /home/agent/agent.log' }]).length, 1, 'without --run-check-follows');
  assert.equal(one([checkout, { ...last, run: DROPS_REQUIRED_RUN }]).length, 1, 'the run form in a job that is not required');
  assert.ok(one([{ run: 'echo gates' }, last]).length >= 1, 'the node form without a checkout');

  // Task 1231: the job `required` (AC3): the run form with its two variables, exactly the two read scopes, every other job in
  // `needs`, and a checkout that keeps no token.
  const hardener = (endpoints) => ({ uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': endpoints } });
  const needsA = { needs: ['a'], permissions: { ...REQUIRED_PERMISSIONS }, steps: [hardener(`api.github.com:443 ${REQUIRED_LOG_HOST}`), { ...checkout, with: { 'persist-credentials': false } }, { ...last, run: DROPS_REQUIRED_RUN, env: { ...REQUIRED_ENV } }] };
  const gate = (change) => lastStepProblems({ jobs: { a: { steps: [checkout, last] }, required: { ...needsA, ...change } } });
  assert.deepEqual(gate({}), []);
  const lastOf = (change) => [needsA.steps[0], needsA.steps[1], { ...needsA.steps[2], ...change }];
  assert.equal(gate({ steps: lastOf({ run: DROPS_RUN }) }).length, 1, 'the per-job form in required');
  assert.equal(gate({ steps: lastOf({ run: `${DROPS_REQUIRED_RUN} || true` }) }).length, 1, 'required: a swallowed exit code');
  assert.equal(gate({ steps: lastOf({ env: { RUN_ID: REQUIRED_ENV.RUN_ID } }) }).length, 1, 'required: no GH_TOKEN');
  assert.equal(gate({ steps: lastOf({ env: { GH_TOKEN: REQUIRED_ENV.GH_TOKEN } }) }).length, 1, 'required: no RUN_ID');
  assert.equal(gate({ steps: lastOf({ env: { ...REQUIRED_ENV, GH_TOKEN: '${{ secrets.GITHUB_TOKEN }}' } }) }).length, 1, 'required: another token');
  assert.equal(gate({ steps: lastOf({ env: { ...REQUIRED_ENV, EXTRA: '1' } }) }).length, 1, 'required: another variable');
  assert.equal(gate({ steps: lastOf({ env: undefined }) }).length, 1, 'required: no env');
  assert.equal(gate({ steps: lastOf({ if: undefined }) }).length, 1, 'required: no if: always()');
  assert.equal(gate({ steps: lastOf({ 'continue-on-error': true }) }).length, 1, 'required: continue-on-error');
  assert.equal(gate({ steps: [needsA.steps[0], needsA.steps[2]] }).length, 1, 'required: no checkout');
  assert.equal(gate({ steps: [needsA.steps[0], checkout, needsA.steps[2]] }).length, 1, 'required: the checkout keeps the token');
  assert.equal(gate({ steps: [needsA.steps[0], { ...checkout, with: { 'persist-credentials': true } }, needsA.steps[2]] }).length, 1, 'required: persist-credentials true');
  // Task 1231 Revision 1 R1-2 (Review 1 F1): the log download is redirected to the results storage; `required` lists its wildcard.
  const withList = (endpoints) => gate({ steps: [hardener(endpoints), needsA.steps[1], needsA.steps[2]] });
  assert.deepEqual(withList(`${REQUIRED_LOG_HOST} api.github.com:443`), [], 'the entry in another place of the list');
  const lacks = withList('api.github.com:443 github.com:443 raw.githubusercontent.com:443 release-assets.githubusercontent.com:443 results-receiver.actions.githubusercontent.com:443');
  assert.equal(lacks.length, 1, 'required: the list of the reviewed tree, without the results storage');
  assert.match(lacks[0], /allowed-endpoints lacks \*\.blob\.core\.windows\.net:443/);
  assert.equal(withList('api.github.com:443 productionresultssa31.blob.core.windows.net:443').length, 1, 'required: one shard host is not the wildcard');
  assert.equal(withList('api.github.com:443 *.blob.core.windows.net').length, 1, 'required: the wildcard without its port');
  assert.equal(withList('').length, 1, 'required: an empty list');
  assert.equal(gate({ steps: [needsA.steps[1], needsA.steps[2]] }).length, 1, 'required: no Harden-Runner step');
  for (const [why, permissions] of [
    ['no permissions', undefined],
    ['{}', {}],
    ['contents only', { contents: 'read' }],
    ['actions only', { actions: 'read' }],
    ['actions write', { actions: 'write', contents: 'read' }],
    ['contents write', { actions: 'read', contents: 'write' }],
    ['a third scope', { ...REQUIRED_PERMISSIONS, 'pull-requests': 'read' }],
  ]) assert.equal(gate({ permissions }).length, 1, `required permissions: ${why}`);
  for (const [why, needs] of [['no needs', undefined], ['an empty list', []], ['another job', ['a', 'b']], ['the wrong job', ['b']]]) {
    assert.equal(gate({ needs }).length, 1, `required needs: ${why}`);
  }
  assert.deepEqual(gate({ needs: 'a' }), [], 'a single job as a string');
  const wf = structuredClone(ci);
  wf.jobs.newgate = { 'runs-on': 'ubuntu-24.04', steps: [checkout, { run: 'npm ci' }] };
  assert.ok(lastStepProblems(wf).includes(`ci.yml newgate: the last step is not "${DROPS_STEP}"`));

  assert.deepEqual(launchProblems("const b = await chromium.launch({ args: ['--disable-quic'] });", 'f', 1), []);
  assert.deepEqual(launchProblems("await chromium.launch({ headless: true, args: ['--disable-quic'] });", 'f', 1), []);
  assert.equal(launchProblems('const b = await chromium.launch();', 'f', 1).length, 1, 'no options');
  assert.equal(launchProblems('const b = await chromium.launch({ headless: true });', 'f', 1).length, 1, 'no args');
  assert.equal(launchProblems("chromium.launch({ args: ['--disable-gpu'] }); // --disable-quic", 'f', 1).length, 1, 'only a comment');
  assert.equal(launchProblems("chromium.launch({ args: ['--disable-quic'] }); chromium.launch();", 'f', 2).length, 1, 'one of two');
  assert.equal(launchProblems('', 'f', 1).length, 1, 'an empty file is not a pass');

  const dsn = '"https://7fcf7dd0859713c0b1f918d49bb3366b@o4511243338973184.ingest.de.sentry.io/4511243349131344"';
  assert.deepEqual(dsnProblems(`Sentry.init({\n  dsn: process.env.GITHUB_ACTIONS === "true" ? undefined : ${dsn},\n});`, 'f'), []);
  assert.equal(dsnProblems(`Sentry.init({\n  dsn: ${dsn},\n});`, 'f').length, 1, 'the production DSN in CI');
  assert.equal(dsnProblems(`Sentry.init({\n  dsn: process.env.CI ? undefined : ${dsn},\n});`, 'f').length, 1, 'another condition');
  assert.equal(dsnProblems('', 'f').length, 1, 'an empty file is not a pass');
});

// Task 1231: the two former shell-form tests (Revision 7 R2, R4 and Revision 8 R2) keep every case and run it through the run
// form: the planted agent log is the own log of `required` (the job `CI Required`), and one other job `Quality`, with the
// canary refusal and nothing else, is the run's only other job log. The step itself is held to the run form by
// `lastStepProblems(ci)`; an empty own log is exit 2, never a pass.
const REQUIRED_OTHER_JOB = { id: 1, name: 'Quality', status: 'completed', conclusion: 'success' };
const CANARY_REFUSAL = ['domain not allowed: example.org.', 'ip address dropped: 54.185.253.63'];
function requiredRun(lines) {
  const stamp = (prefix, day) => (l) => `${prefix}${day} GMT:${l}\n`;
  const own = lines.map(stamp('', 'Sat, 12 Dec 2026 14:12:50')).join('');
  const other = CANARY_REFUSAL.map(stamp('2026-12-12T14:12:00.0000000Z ', 'Sat, 12 Dec 2026 14:12:50')).join('');
  return runJobsVerdict({ jobs: [REQUIRED_OTHER_JOB], readLog: () => other, ownText: own });
}

test('the required job\'s run form passes a time-service drop and fails a metadata-service drop (Revision 7 R2, R4, Task 1231)', () => {
  const step = (ci.jobs?.required?.steps ?? []).at(-1);
  assert.equal(step?.name, DROPS_STEP);
  assert.equal(String(step.run).trim(), DROPS_REQUIRED_RUN, 'the step reads /home/agent/agent.log and the jobs of the run');
  const time = requiredRun(['ip address dropped: 169.254.169.123', ...CANARY_REFUSAL]);
  assert.equal(time.code, 0, time.lines.join('\n'));
  const metadata = requiredRun([...CANARY_REFUSAL, 'ip address dropped: 169.254.169.254']);
  assert.equal(metadata.code, 1);
  assert.deepEqual(metadata.lines, ["CI Required: ip address dropped: 169.254.169.254 (resolved for: no lookup of it in the job's agent log)"]);
  assert.equal(requiredRun(CANARY_REFUSAL).code, 0, 'only the canary');
  const empty = requiredRun([]);
  assert.equal(empty.code, 2, 'an empty agent log is not a pass');
  assert.match(empty.lines[0], /holds no agent line/);
  const noCanary = requiredRun(['ip address dropped: 169.254.169.123']);
  assert.equal(noCanary.code, 1, 'a time-service drop without the canary refusal is not a pass');
  assert.deepEqual(noCanary.lines, ['CI Required: no agent log with the canary refusal']);
});

// Revision 8 R2 (Review 12 F12): a drop before the first canary line of an address no `domain resolved` line returned is
// left out (run 49079953097, authz: a pool.ntp.org server chrony queried before the step stopped it).
test('the required job\'s run form leaves out a no-lookup drop before the canary refusal and no other (Revision 8 R2, Task 1231)', () => {
  const drop = 'ip address dropped: 216.230.233.39';
  const before = requiredRun([drop, ...CANARY_REFUSAL]);
  assert.equal(before.code, 0, before.lines.join('\n'));
  const after = requiredRun([...CANARY_REFUSAL, drop]);
  assert.equal(after.code, 1);
  assert.deepEqual(after.lines, ["CI Required: ip address dropped: 216.230.233.39 (resolved for: no lookup of it in the job's agent log)"]);
  assert.equal(requiredRun([drop, ...CANARY_REFUSAL, drop]).code, 1, 'the same address again after the canary refusal');
  assert.equal(requiredRun([...CANARY_REFUSAL, drop, ...CANARY_REFUSAL]).code, 1, 'a drop between two canary refusals is after the first');
  const resolved = 'domain resolved: api.github.com., ip address: 216.230.233.39, TTL: 30';
  assert.equal(requiredRun([resolved, drop, ...CANARY_REFUSAL]).code, 1, 'a looked-up address before the canary refusal');
  assert.equal(requiredRun([drop, ...CANARY_REFUSAL, resolved]).code, 1, 'an address looked up later');
  assert.equal(requiredRun([drop]).code, 1, 'no canary refusal');
  assert.equal(requiredRun([]).code, 2, 'an empty agent log');
  const refused = requiredRun([...CANARY_REFUSAL, 'domain not allowed: telemetry.nextjs.org.']);
  assert.equal(refused.code, 1, 'a lookup other than example.org');
  const reverted = requiredRun([...CANARY_REFUSAL, 'Reverted changes']);
  assert.equal(reverted.code, 1, 'the agent took its block away');
});

test('planted: a job without the step, in audit, with an empty or missing list, unpinned or not first is refused (AC3)', () => {
  const ok = () => ({ uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': 'github.com:443\napi.github.com:443\n' } });
  const run = { run: 'npm ci' };
  const one = (steps) => egressProblems({ jobs: { a: { 'runs-on': 'ubuntu-24.04', steps } } });
  assert.deepEqual(one([ok(), block(), run]), []);
  assert.equal(one([run]).length, 1, 'no step');
  assert.equal(one([{ ...ok(), with: { ...ok().with, 'egress-policy': 'audit' } }, block(), run]).length, 1, 'audit');
  assert.equal(one([{ uses: PIN, with: { 'allowed-endpoints': 'github.com:443' } }, block(), run]).length, 1, 'no egress-policy');
  assert.equal(one([{ ...ok(), with: { ...ok().with, 'allowed-endpoints': '' } }, block(), run]).length, 1, 'empty list');
  assert.equal(one([{ ...ok(), with: { ...ok().with, 'allowed-endpoints': ' \n ' } }, block(), run]).length, 1, 'blank list');
  assert.equal(one([{ uses: PIN, with: { 'egress-policy': 'block' } }, block(), run]).length, 1, 'no list');
  assert.equal(one([{ uses: PIN }, block(), run]).length, 2, 'no with: the default block with no list, and no policy named');
  assert.equal(one([run, ok(), block()]).length, 1, 'not the first step');
  assert.equal(one([{ ...ok(), uses: 'step-security/harden-runner@v2' }, block(), run]).length, 1, 'not the pin');
  // Revision 3 R1: the old pin v2.22.2 refused allowed hosts (Review 4 F3).
  assert.equal(one([{ ...ok(), uses: 'step-security/harden-runner@dc2769abcc0fcfbadfc1df54081c1608579ef6b2' }, block(), run]).length, 1, 'the old pin');
  // a job added later without the step is held too (T4)
  const wf = structuredClone(ci);
  wf.jobs.newgate = { 'runs-on': 'ubuntu-24.04', steps: [run] };
  assert.ok(egressProblems(wf).includes('ci.yml newgate: no Harden-Runner step'));
});

test('planted: an excluded host, a wide wildcard and an entry that is not host:port are refused (AC2, AC3)', () => {
  const list = (entries) => egressProblems({ jobs: { a: { steps: [{ uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': entries } }, block()] } } });
  for (const host of EXCLUDED) assert.equal(list(`github.com:443 ${host}:443`).length, 1, host);
  for (const wide of ['*.windows.net:443', '*.core.windows.net:443', '*.com:443', '*:443', '*', '*.githubapp.com:80', '*.blob.core.windows.net']) {
    assert.equal(list(`github.com:443 ${wide}`).length, 1, wide);
  }
  for (const bad of ['github.com', 'github.com:', 'github.com:0', 'github.com:65536', 'github.com:44a', 'localhost:443', 'GitHub.com:443', 'github..com:443', 'https://github.com:443']) {
    assert.equal(list(`api.github.com:443 ${bad}`).length, 1, bad);
  }
  // Revision 1: apt reads the regional Ubuntu mirror over HTTP; only that name space, only on port 80.
  for (const wide of ['*.archive.ubuntu.com:80', '*.ubuntu.com:80', '*.ec2.archive.ubuntu.com:443']) {
    assert.equal(list(`github.com:443 ${wide}`).length, 1, wide);
  }
  // Revision 2: a list with one Ubuntu mirror and not the other is refused.
  for (const one of UBUNTU_MIRRORS) assert.equal(list(`github.com:443 ${one}`).length, 1, one);
  assert.deepEqual(list([...WILDCARDS, 'azure.archive.ubuntu.com:80'].join('\n')), []);
  assert.deepEqual(list('registry.npmjs.org:443 productionresultssa6.blob.core.windows.net:443'), []);
  assert.deepEqual(list('*.ec2.archive.ubuntu.com:80 azure.archive.ubuntu.com:80'), []);
});

test('planted: a job whose block is not proved in force is refused (AC5, Revision 3 R2, R3)', () => {
  const hr = { uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': 'github.com:443' } };
  const run = { run: 'npm ci' };
  const one = (steps) => egressProblems({ jobs: { a: { steps } } });
  assert.deepEqual(one([hr, block(), run]), []);
  assert.equal(one([hr, run]).length, 1, 'without the step');
  assert.equal(one([hr, run, block()]).length, 1, 'later than second');
  for (const check of BLOCK_CHECKS) {
    const without = block();
    without.run = without.run.split('\n').filter((l) => l.trim() !== check).join('\n');
    assert.equal(one([hr, without, run]).length, 1, `without ${check}`);
  }
  assert.equal(one([hr, { ...block(), run: block().run.replace('https://example.org', 'https://github.com') }, run]).length, 1, 'the refusal probes an allowed host');
  assert.equal(one([hr, { ...block(), 'continue-on-error': true }, run]).length, 1, 'continue-on-error');
  assert.equal(one([hr, { ...block(), if: 'always()' }, run]).length, 1, 'an if');
  assert.equal(one([hr, { ...block(), name: 'Egress check' }, run]).length, 1, 'renamed');
  // Task 1276 Revision 1 (Review 1 F2): every line stands in the step, but a name is looked up before the link is cleared
  const [status, reverted, dns, allowed, ...rest] = BLOCK_CHECKS;
  const moved = one([hr, { ...block(), run: [status, reverted, allowed, dns, ...rest].join('\n') }, run]);
  assert.equal(moved.length, 1, 'the DNS line after the request to the allowed host');
  assert.match(moved[0], /"Egress block in force"/);
  // the step is its checks and nothing else: any other command may send a name out, or give the link a server again
  const withRun = (lines) => one([hr, { ...block(), run: lines.join('\n') }, run]);
  assert.equal(withRun(['curl -sS https://github.com', ...BLOCK_CHECKS]).length, 1, 'a request before the link is cleared');
  assert.equal(withRun([...BLOCK_CHECKS, 'sudo resolvectl dns "$link" 168.63.129.16']).length, 1, 'the server given back to the link');
  assert.deepEqual(withRun(['# a comment runs nothing', ...BLOCK_CHECKS]), [], 'a comment line');
  assert.equal(one([hr, { ...block(), shell: 'bash -c true {0}' }, run]).length, 1, 'a shell that does not run the script');
});

test('[AC8] only the jobs of ci.yml that install the browser may reach the hosts it comes from, and each of them may', () => {
  assert.deepEqual(browserHostProblems(ci), []);
});

test('[AC8] planted: a missing host, a host in a job with no browser and a workflow with no browser are refused', () => {
  const job = (run, ...hosts) => ({ steps: [{ uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': ['github.com:443', ...hosts].join(' ') } }, { run }] });
  const installs = job('npx playwright install chromium --with-deps', ...BROWSER_HOSTS);
  const other = job('npm ci');
  assert.deepEqual(browserHostProblems({ jobs: { installs, other } }), []);
  for (const host of BROWSER_HOSTS) {
    const lacking = job('npx playwright install chromium', ...BROWSER_HOSTS.filter((h) => h !== host));
    assert.deepEqual(browserHostProblems({ jobs: { lacking } }), [`ci.yml lacking: installs the browser, but allowed-endpoints lacks ${host}`]);
    assert.deepEqual(browserHostProblems({ jobs: { installs, other: job('npm ci', host) } }), [`ci.yml other: installs no browser, but allowed-endpoints holds ${host}`]);
  }
  const none = 'ci.yml: no job installs a browser, so the rule read nothing';
  assert.deepEqual(browserHostProblems({ jobs: { other } }), [none]);
  assert.deepEqual(browserHostProblems({ jobs: {} }), [none]);
  assert.deepEqual(browserHostProblems(undefined), [none]);
});

function block() {
  return { name: BLOCK_STEP, run: `${BLOCK_CHECKS.join('\n')}\n` };
}
