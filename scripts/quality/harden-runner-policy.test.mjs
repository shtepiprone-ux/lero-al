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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ci = yaml.load(readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));

// v2.22.2, the pin every job keeps (kickoff, "Kept as on main").
export const PIN = 'step-security/harden-runner@dc2769abcc0fcfbadfc1df54081c1608579ef6b2';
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
  }
  return out;
}

test('every job of ci.yml blocks egress to its own allowed-endpoints (AC1, AC2)', () => {
  assert.ok(Object.keys(ci.jobs ?? {}).length >= 14, 'the jobs of ci.yml were read');
  assert.deepEqual(egressProblems(ci), []);
});

test('planted: a job without the step, in audit, with an empty or missing list, unpinned or not first is refused (AC3)', () => {
  const ok = () => ({ uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': 'github.com:443\napi.github.com:443\n' } });
  const run = { run: 'npm ci' };
  const one = (steps) => egressProblems({ jobs: { a: { 'runs-on': 'ubuntu-24.04', steps } } });
  assert.deepEqual(one([ok(), run]), []);
  assert.equal(one([run]).length, 1, 'no step');
  assert.equal(one([{ ...ok(), with: { ...ok().with, 'egress-policy': 'audit' } }, run]).length, 1, 'audit');
  assert.equal(one([{ uses: PIN, with: { 'allowed-endpoints': 'github.com:443' } }, run]).length, 1, 'no egress-policy');
  assert.equal(one([{ ...ok(), with: { ...ok().with, 'allowed-endpoints': '' } }, run]).length, 1, 'empty list');
  assert.equal(one([{ ...ok(), with: { ...ok().with, 'allowed-endpoints': ' \n ' } }, run]).length, 1, 'blank list');
  assert.equal(one([{ uses: PIN, with: { 'egress-policy': 'block' } }, run]).length, 1, 'no list');
  assert.equal(one([{ uses: PIN }, run]).length, 2, 'no with: the default block with no list, and no policy named');
  assert.equal(one([run, ok()]).length, 1, 'not the first step');
  assert.equal(one([{ ...ok(), uses: 'step-security/harden-runner@v2' }, run]).length, 1, 'not the pin');
  // a job added later without the step is held too (T4)
  const wf = structuredClone(ci);
  wf.jobs.newgate = { 'runs-on': 'ubuntu-24.04', steps: [run] };
  assert.ok(egressProblems(wf).includes('ci.yml newgate: no Harden-Runner step'));
});

test('planted: an excluded host, a wide wildcard and an entry that is not host:port are refused (AC2, AC3)', () => {
  const list = (entries) => egressProblems({ jobs: { a: { steps: [{ uses: PIN, with: { 'egress-policy': 'block', 'allowed-endpoints': entries } }] } } });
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
