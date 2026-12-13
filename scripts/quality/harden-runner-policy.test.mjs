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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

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
// connection; `required` has no checkout, so it runs the same verdict in the shell. Revision 6 R2 (Review 8 F8): and on
// the agent line `Reverted changes` (agent v0.18.2 `agent.go:479`), written when the agent takes its block away.
// Revision 7 R2 (Review 10 F10): a drop of exactly 169.254.169.123, the Amazon Time Sync Service, is left out.
export const DROPS_STEP = 'No refused connection';
export const DROPS_RUN = 'node scripts/quality/harden-runner-drops.mjs --agent-log /home/agent/agent.log';
export const DROPS_SHELL = [
  'log=/home/agent/agent.log',
  'if [ ! -s "$log" ]; then echo "::error::no agent log: the refused connections cannot be read"; exit 1; fi',
  'if grep -qE "GMT:Reverted changes$" "$log"; then echo "::error::the agent reverted its changes: egress was not blocked"; exit 1; fi',
  'if ! grep -qE "GMT:domain not allowed: example\\.org\\.?$" "$log"; then echo "::error::the agent log lacks the canary refusal of example.org"; exit 1; fi',
  // Revision 8 R2 (Review 12 F12): a drop before the first canary line of an address no `domain resolved` line returned
  // is left out (POSIX awk: the log read twice, `NR == FNR` the first pass finds the first canary line and the looked-up
  // addresses; `split` takes an ERE separator).
  `if awk 'NR == FNR { if (!first && $0 ~ /GMT:domain not allowed: example\\.org\\.?$/) first = FNR; if ($0 ~ /GMT:domain resolved: /) { split($0, a, ", ip address: "); split(a[2], b, ","); seen[b[1]] = 1 } next } /GMT:ip address dropped: / { ip = $0; sub(/.*GMT:ip address dropped: /, "", ip); if (ip == "54.185.253.63" || ip == "169.254.169.123") next; if (FNR < first + 0 && ip ~ /^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$/ && !(ip in seen)) next; print; bad = 1 } END { exit bad ? 0 : 1 }' "$log" "$log"; then echo "::error::the agent dropped a connection"; exit 1; fi`,
  'if grep -E "GMT:domain not allowed: " "$log" | grep -vE "GMT:domain not allowed: example\\.org\\.?$"; then echo "::error::the agent refused a lookup other than example.org"; exit 1; fi',
];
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

/** Why the step after Harden-Runner does not prove the block is in force (AC5); empty when it does. */
export function blockStepProblems(steps, at, name) {
  const next = steps[at + 1];
  if (next?.name !== BLOCK_STEP) {
    const later = steps.findIndex((s) => s.name === BLOCK_STEP);
    return [`${name}: "${BLOCK_STEP}" is ${later < 0 ? 'missing' : `step ${later + 1}`}, not right after Harden-Runner`];
  }
  const out = [];
  if (next.if !== undefined || next['continue-on-error'] !== undefined) out.push(`${name}: "${BLOCK_STEP}" has an if or continue-on-error, so it may not fail the job`);
  const lines = String(next.run ?? '').split('\n').map((l) => l.trim());
  for (const check of BLOCK_CHECKS) if (!lines.includes(check)) out.push(`${name}: "${BLOCK_STEP}" lacks the check ${check}`);
  return out;
}

/** Why the workflow does not turn Next.js and Storybook telemetry off for every job (Revision 5 R3); empty when it does. */
export function telemetryProblems(workflow, file = 'ci.yml') {
  return TELEMETRY_OFF.filter((v) => String(workflow?.env?.[v] ?? '') !== '1').map((v) => `${file}: the workflow env lacks ${v}: "1"`);
}

/** Every job whose last step does not fail it on a refused connection (Revision 5 R6, AC6); empty when every job holds. */
export function lastStepProblems(workflow, file = 'ci.yml') {
  const out = [];
  for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
    const name = `${file} ${id}`;
    const steps = job.steps ?? [];
    const last = steps.at(-1);
    if (last?.name !== DROPS_STEP) { out.push(`${name}: the last step is not "${DROPS_STEP}"`); continue; }
    if (last.if !== 'always()') out.push(`${name}: "${DROPS_STEP}" lacks if: always(), so a failed step skips it`);
    if (last['continue-on-error'] !== undefined) out.push(`${name}: "${DROPS_STEP}" has continue-on-error, so it may not fail the job`);
    const checkout = steps.some((s) => String(s.uses ?? '').startsWith('actions/checkout@'));
    const lines = String(last.run ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (checkout) {
      if (lines.length !== 1 || lines[0] !== DROPS_RUN) out.push(`${name}: "${DROPS_STEP}" does not run ${DROPS_RUN}`);
    } else {
      for (const check of DROPS_SHELL) if (!lines.includes(check)) out.push(`${name}: "${DROPS_STEP}" lacks the check ${check}`);
    }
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
  const shell = { name: DROPS_STEP, if: 'always()', run: `${DROPS_SHELL.join('\n')}\n` };
  const one = (steps) => lastStepProblems({ jobs: { a: { steps } } });
  assert.deepEqual(one([checkout, { run: 'npm ci' }, last]), []);
  assert.deepEqual(one([{ run: 'echo gates' }, shell]), []);
  assert.equal(one([checkout, last, { run: 'npm ci' }]).length, 1, 'another last step');
  assert.equal(one([checkout, { run: 'npm ci' }]).length, 1, 'no such step');
  assert.equal(one([checkout, { ...last, if: undefined }]).length, 1, 'no if: always()');
  assert.equal(one([checkout, { ...last, if: 'success()' }]).length, 1, 'if: success()');
  assert.equal(one([checkout, { ...last, 'continue-on-error': true }]).length, 1, 'continue-on-error');
  assert.equal(one([checkout, { ...last, run: 'node scripts/quality/harden-runner-drops.mjs 1' }]).length, 1, 'not --agent-log');
  assert.equal(one([checkout, { ...last, run: `${DROPS_RUN} || true` }]).length, 1, 'a swallowed exit code');
  assert.ok(one([{ run: 'echo gates' }, last]).length >= 1, 'the node form without a checkout');
  for (const check of DROPS_SHELL) {
    const without = { ...shell, run: DROPS_SHELL.filter((l) => l !== check).join('\n') };
    assert.equal(one([{ run: 'echo gates' }, without]).length, 1, `without ${check}`);
  }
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

// GitHub runs a `run:` with no `shell:` as `bash -e {0}` on Linux (docs: workflow syntax, `jobs.<job_id>.defaults.run.shell`).
// The planted log sits in a directory of its own and the step reads it by a relative name, so any bash on the PATH finds it.
test('the required job\'s shell form passes a time-service drop and fails a metadata-service drop (Revision 7 R2, R4)', (t) => {
  const step = (ci.jobs?.required?.steps ?? []).at(-1);
  assert.equal(step?.name, DROPS_STEP);
  const script = String(step.run).replace(/^log=\/home\/agent\/agent\.log$/m, 'log=agent.log');
  assert.notEqual(script, String(step.run), 'the step reads /home/agent/agent.log');
  const dir = mkdtempSync(path.join(tmpdir(), 'hr-shell-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shell = (lines) => {
    writeFileSync(path.join(dir, 'agent.log'), lines.map((l) => `Sat, 12 Dec 2026 14:12:50 GMT:${l}\n`).join(''));
    return spawnSync('bash', ['-e', '-c', script], { cwd: dir, encoding: 'utf8' });
  };
  const canary = ['domain not allowed: example.org.', 'ip address dropped: 54.185.253.63'];
  const time = shell(['ip address dropped: 169.254.169.123', ...canary]);
  assert.equal(time.status, 0, time.stdout + time.stderr);
  const metadata = shell([...canary, 'ip address dropped: 169.254.169.254']);
  assert.equal(metadata.status, 1, metadata.stdout + metadata.stderr);
  assert.match(metadata.stdout, /::error::the agent dropped a connection/);
  assert.equal(shell(canary).status, 0, 'only the canary');
  const empty = shell([]);
  assert.equal(empty.status, 1, 'an empty agent log is not a pass');
  assert.match(empty.stdout, /::error::no agent log/);
  const noCanary = shell(['ip address dropped: 169.254.169.123']);
  assert.equal(noCanary.status, 1, 'a time-service drop without the canary refusal is not a pass');
});

// Revision 8 R2 (Review 12 F12): a drop before the first canary line of an address no `domain resolved` line returned is
// left out (run 49079953097, authz: a pool.ntp.org server chrony queried before the step stopped it).
test('the required job\'s shell form leaves out a no-lookup drop before the canary refusal and no other (Revision 8 R2)', (t) => {
  const step = (ci.jobs?.required?.steps ?? []).at(-1);
  const script = String(step?.run).replace(/^log=\/home\/agent\/agent\.log$/m, 'log=agent.log');
  const dir = mkdtempSync(path.join(tmpdir(), 'hr-shell8-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shell = (lines) => {
    writeFileSync(path.join(dir, 'agent.log'), lines.map((l) => `Sun, 13 Dec 2026 07:06:07 GMT:${l}\n`).join(''));
    return spawnSync('bash', ['-e', '-c', script], { cwd: dir, encoding: 'utf8' });
  };
  const drop = 'ip address dropped: 216.230.233.39';
  const canary = ['domain not allowed: example.org.', 'ip address dropped: 54.185.253.63'];
  const before = shell([drop, ...canary]);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  const after = shell([...canary, drop]);
  assert.equal(after.status, 1, after.stdout + after.stderr);
  assert.match(after.stdout, /::error::the agent dropped a connection/);
  assert.equal(shell([drop, ...canary, drop]).status, 1, 'the same address again after the canary refusal');
  assert.equal(shell([...canary, drop, ...canary]).status, 1, 'a drop between two canary refusals is after the first');
  const resolved = 'domain resolved: api.github.com., ip address: 216.230.233.39, TTL: 30';
  assert.equal(shell([resolved, drop, ...canary]).status, 1, 'a looked-up address before the canary refusal');
  assert.equal(shell([drop, ...canary, resolved]).status, 1, 'an address looked up later');
  assert.equal(shell([drop]).status, 1, 'no canary refusal');
  assert.equal(shell([]).status, 1, 'an empty agent log');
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
});

function block() {
  return { name: BLOCK_STEP, run: `${BLOCK_CHECKS.join('\n')}\n` };
}
