// node --test scripts/quality/harden-runner-drops.test.mjs
// Task 1190 Revision 3 R4 (Review 4 F3): `harden-runner-drops.mjs <run-id>` exits 1 when a job's agent log holds
// `ip address dropped: <ip>` for an address no example.org lookup returned, naming the job, the address and the host
// it was resolved for. Planted: a run log with such a line, and one with only the canary's.
// Revision 5 R8 (Review 7 F6, F7): a non-canary DNS refusal is a finding; `--agent-log <path>` judges one job's raw agent
// log: a drop → 1, only the canary → 0, an empty, missing or agent-less file → 2.
// Revision 6 R3 (Review 8 F8): the agent line `Reverted changes` (agent v0.18.2 `agent.go:479`) → 1 in both modes.
// Revision 7 R4 (Review 10 F10): a drop of exactly 169.254.169.123 is a note (0); 169.254.169.254 and every other address → 1.
// Revision 8 R4 (Review 12 F12, F13): a no-lookup drop before the canary refusal is a note (0), after it or of a looked-up
// address a finding (1); in a run log, a no-lookup drop another job resolved for (*.)stepsecurity.io is a note (0), any
// other host, look-alikes included, a finding (1).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drops, SINKHOLE, validRunId, verdict } from './harden-runner-drops.mjs';

const POST = 'Post Run step-security/harden-runner@a0aec960f8e7f7f2a0335a089fb53d28a4bedeab';
// `gh run view --log` names the steps of a matrix job `UNKNOWN STEP` (run 48639131407).
const MATRIX = 'UNKNOWN STEP';
const line = (job, step, text) => `${job}\t${step}\t2026-12-10T20:39:32.7455653Z Thu, 10 Dec 2026 20:25:51 GMT:${text}`;

test('a drop of an address no example.org lookup returned is named with its job, address and host', () => {
  const log = [
    line('Locale leak (5/6)', MATRIX, 'domain resolved: github.com., ip address: 140.82.113.3, TTL: 30'),
    line('Locale leak (5/6)', MATRIX, 'domain resolved: nodejs.org., ip address: 104.16.212.131, TTL: 30'),
    line('Locale leak (5/6)', MATRIX, 'ip address dropped: 104.16.212.131'),
    line('Locale leak (5/6)', MATRIX, 'ip address dropped: 140.82.113.21'),
    line('Quality', POST, 'domain resolved: github.com., ip address: 140.82.113.3, TTL: 30'),
  ].join('\n');
  assert.deepEqual(drops(log), [
    { job: 'Locale leak (5/6)', ip: '104.16.212.131', hosts: ['nodejs.org.'] },
    { job: 'Locale leak (5/6)', ip: '140.82.113.21', hosts: [] },
  ]);
});

test('a run log with only the canary drop gives nothing (the block refused example.org)', () => {
  const log = [
    line('Quality', POST, 'domain resolved: github.com., ip address: 140.82.113.3, TTL: 30'),
    line('Quality', POST, 'domain not allowed: example.org.'),
    line('Quality', POST, `ip address dropped: ${SINKHOLE}`),
    line('CI Required', POST, 'domain not allowed: example.org.'),
    line('CI Required', POST, `ip address dropped: ${SINKHOLE}`),
  ].join('\n');
  assert.deepEqual(drops(log), []);
});

test('the sinkhole is the canary only in a job that refused example.org; a line without the agent\'s time is not its log', () => {
  const log = [
    line('Unit', POST, 'domain not allowed: telemetry.nextjs.org.'),
    line('Unit', POST, `ip address dropped: ${SINKHOLE}`),
    'Unit\tRun npm test\t2026-12-10T20:39:32.7455653Z ip address dropped: 9.9.9.9',
    line('Quality', POST, 'domain resolved: example.org., ip address: 23.192.228.80, TTL: 30'),
    line('Quality', POST, 'ip address dropped: 23.192.228.80'),
  ].join('\n');
  assert.deepEqual(drops(log), [{ job: 'Unit', ip: SINKHOLE, hosts: ['telemetry.nextjs.org.'] }]);
});

// Revision 4 (Review 5 F5): every job is a positive control; a log the agent never wrote to is not a pass.
test('a job with no agent line of the canary refusal is named and the verdict is 1', () => {
  const log = [
    'Unit\tUNKNOWN STEP\t2026-12-10T20:24:31.0000000Z npm ci',
    line('Quality', POST, 'domain not allowed: example.org.'),
    line('Quality', POST, `ip address dropped: ${SINKHOLE}`),
    line('CI Required', POST, 'domain resolved: github.com., ip address: 140.82.113.3, TTL: 30'),
  ].join('\n');
  const { code, lines } = verdict(log);
  assert.equal(code, 1);
  assert.ok(lines.includes('Unit: no agent log with the canary refusal'), lines.join('\n'));
  assert.ok(lines.includes('CI Required: no agent log with the canary refusal'), lines.join('\n'));
  assert.ok(!lines.some((l) => l.startsWith('Quality:')), lines.join('\n'));
});

test('a job with the canary refusal and no other drop gives verdict 0', () => {
  const log = [
    line('Quality', MATRIX, 'domain resolved: github.com., ip address: 140.82.113.3, TTL: 30'),
    line('Quality', MATRIX, 'domain not allowed: example.org.'),
    line('Quality', MATRIX, `ip address dropped: ${SINKHOLE}`),
  ].join('\n');
  assert.equal(verdict(log).code, 0);
});

// Revision 6 R3 (Review 8 F8): after a revert the agent drops and refuses nothing, so only its own line tells.
test('a job whose agent log holds the canary refusal and Reverted changes is named and the verdict is 1', () => {
  const log = [
    line('Locale leak (5/6)', MATRIX, 'domain not allowed: example.org.'),
    line('Locale leak (5/6)', MATRIX, `ip address dropped: ${SINKHOLE}`),
    line('Locale leak (5/6)', MATRIX, 'Error in Initialization dns proxy stopped'),
    line('Locale leak (5/6)', MATRIX, 'Reverted changes'),
    line('Quality', POST, 'domain not allowed: example.org.'),
  ].join('\n');
  const { code, lines } = verdict(log);
  assert.equal(code, 1);
  assert.deepEqual(lines, ['Locale leak (5/6): the agent reverted its changes: egress was not blocked']);
});

// Revision 7 R2 (Review 10 F10): the runner's time query to the Amazon Time Sync Service can come before any step; that
// one address is a note, every other address, link-local or not, a finding.
test('a drop of exactly the time service is a note and the verdict is 0; any other link-local drop is a finding', () => {
  const time = [
    line('Click-shield (production build, real interactions)', POST, 'ip address dropped: 169.254.169.123'),
    line('Click-shield (production build, real interactions)', POST, 'domain not allowed: example.org.'),
    line('Click-shield (production build, real interactions)', POST, `ip address dropped: ${SINKHOLE}`),
  ].join('\n');
  assert.deepEqual(verdict(time), {
    code: 0,
    lines: [],
    notes: ['Click-shield (production build, real interactions): the time service 169.254.169.123 was dropped (link-local, Amazon Time Sync Service)'],
  });
  for (const ip of ['169.254.169.254', '169.254.169.12', '169.254.169.124', '169.254.170.2']) {
    const other = [line('Unit', POST, 'domain not allowed: example.org.'), line('Unit', POST, `ip address dropped: ${ip}`)].join('\n');
    assert.deepEqual(verdict(other), {
      code: 1,
      lines: [`Unit: ip address dropped: ${ip} (resolved for: no lookup of it in the job's agent log)`],
      notes: [],
    }, ip);
  }
});

test('an empty log, or one with no job line, gives the usage and gh error code 2', () => {
  for (const log of ['', '\n\n', 'no tab here\n']) assert.equal(verdict(log).code, 2, JSON.stringify(log));
});

// Revision 5 R5 (a) (Review 7 F6): the agent refused telemetry.nextjs.org, storybook.js.org and production Sentry and the
// command passed; a DNS refusal of any host but the canary is a finding.
test('a DNS refusal of a host other than example.org is named with its job and host and the verdict is 1', () => {
  const log = [
    line('Unit', POST, 'domain not allowed: example.org.'),
    line('Unit', POST, 'domain not allowed: telemetry.nextjs.org.'),
    line('Unit', POST, `ip address dropped: ${SINKHOLE}`),
    line('Quality', POST, 'domain not allowed: example.org.'),
  ].join('\n');
  const { code, lines } = verdict(log);
  assert.equal(code, 1);
  assert.deepEqual(lines, ['Unit: domain not allowed: telemetry.nextjs.org']);
});

// Revision 5 R5 (b), R8 (Review 7 F7): the last step of every job runs the command on the job's own agent log.
const SCRIPT = fileURLToPath(new URL('./harden-runner-drops.mjs', import.meta.url));
const raw = (text) => `Thu, 10 Dec 2026 22:22:44 GMT:${text}`;
const DIR = mkdtempSync(path.join(tmpdir(), 'hr-drops-'));
after(() => rmSync(DIR, { recursive: true, force: true }));
let logs = 0;
const agentLog = (content) => {
  const file = path.join(DIR, `agent-${(logs += 1)}.log`);
  if (content !== undefined) writeFileSync(file, content);
  return file;
};
const run = (file) => spawnSync(process.execPath, [SCRIPT, '--agent-log', file], { encoding: 'utf8' });

test('--agent-log: a drop no canary lookup explains, or a non-canary DNS refusal, exits 1 and is named', () => {
  const drop = run(agentLog([
    raw('[buildInfo] tag=v0.18.2 commit=c6d4cb03d27d3c550d1a653632b6be0492c40f93 branch=HEAD '),
    raw('domain not allowed: example.org.'),
    raw(`ip address dropped: ${SINKHOLE}`),
    raw('domain resolved: images.unsplash.com., ip address: 151.101.2.208, TTL: 30'),
    raw('ip address dropped: 151.101.2.208'),
  ].join('\n')));
  assert.equal(drop.status, 1, drop.stdout + drop.stderr);
  assert.match(drop.stdout, /ip address dropped: 151\.101\.2\.208 \(resolved for: images\.unsplash\.com\)/);
  const dns = run(agentLog([raw('domain not allowed: example.org.'), raw('domain not allowed: storybook.js.org.')].join('\n')));
  assert.equal(dns.status, 1, dns.stdout + dns.stderr);
  assert.match(dns.stdout, /domain not allowed: storybook\.js\.org/);
  const noCanary = run(agentLog(raw('domain resolved: github.com., ip address: 140.82.113.3, TTL: 30')));
  assert.equal(noCanary.status, 1, noCanary.stdout + noCanary.stderr);
});

test('--agent-log: the canary refusal and Reverted changes exit 1 (Revision 6 R3)', () => {
  const reverted = run(agentLog([raw('domain not allowed: example.org.'), raw('Reverted changes'), ''].join('\n')));
  assert.equal(reverted.status, 1, reverted.stdout + reverted.stderr);
  assert.match(reverted.stdout, /: the agent reverted its changes: egress was not blocked$/m);
});

test('--agent-log: only the canary refusal exits 0', () => {
  const ok = run(agentLog([
    raw('domain resolved: github.com., ip address: 140.82.113.3, TTL: 30'),
    raw('domain not allowed: example.org.'),
    raw(`ip address dropped: ${SINKHOLE}`),
    '',
  ].join('\n')));
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

test('--agent-log: the canary refusal and a time-service drop exit 0 with the note; a metadata-service drop exits 1 (Revision 7 R4)', () => {
  const time = run(agentLog([
    raw('ip address dropped: 169.254.169.123'),
    raw('domain not allowed: example.org.'),
    raw(`ip address dropped: ${SINKHOLE}`),
    '',
  ].join('\n')));
  assert.equal(time.status, 0, time.stdout + time.stderr);
  assert.match(time.stdout, /: the time service 169\.254\.169\.123 was dropped \(link-local, Amazon Time Sync Service\)$/m);
  const metadata = run(agentLog([raw('domain not allowed: example.org.'), raw('ip address dropped: 169.254.169.254'), ''].join('\n')));
  assert.equal(metadata.status, 1, metadata.stdout + metadata.stderr);
  assert.match(metadata.stdout, /: ip address dropped: 169\.254\.169\.254 \(resolved for: no lookup of it in the job's agent log\)$/m);
  assert.doesNotMatch(metadata.stdout, /time service/);
});

test('--agent-log: an empty file, a missing file and one with no agent line exit 2', () => {
  for (const [label, file, why] of [
    ['empty', agentLog(''), /holds no agent line/],
    ['missing', agentLog(undefined), /cannot be read/],
    ['hello world', agentLog('hello world\n'), /holds no agent line/],
  ]) {
    const result = run(file);
    assert.equal(result.status, 2, label);
    assert.match(result.stderr, why, label);
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--agent-log'], { encoding: 'utf8' }).status, 2, 'no path');
});

// Revision 8 R1 (Review 12 F12): before the canary refusal only Harden-Runner's pre step and the step "Egress block in
// force" have run (run 49079953097, authz: chrony queried the pool server 216.230.233.39 it had resolved before the agent).
const POOL = '216.230.233.39';
const BEFORE_NOTE = `${POOL} was dropped before the job's first step ended (no lookup of it in the agent log)`;

test('a no-lookup drop before the canary refusal is a note; after it, or of a looked-up address, a finding (Revision 8 R1)', () => {
  const authz = 'Authorization regression (real Supabase development project)';
  const before = [
    line(authz, POST, `ip address dropped: ${POOL}`),
    line(authz, POST, 'domain not allowed: example.org.'),
    line(authz, POST, `ip address dropped: ${SINKHOLE}`),
  ].join('\n');
  assert.deepEqual(verdict(before), { code: 0, lines: [], notes: [`${authz}: ${BEFORE_NOTE}`] });
  const afterCanary = [line('Unit', POST, 'domain not allowed: example.org.'), line('Unit', POST, `ip address dropped: ${POOL}`)].join('\n');
  assert.deepEqual(verdict(afterCanary), {
    code: 1,
    lines: [`Unit: ip address dropped: ${POOL} (resolved for: no lookup of it in the job's agent log)`],
    notes: [],
  });
  const twice = [
    line('Unit', POST, `ip address dropped: ${POOL}`),
    line('Unit', POST, 'domain not allowed: example.org.'),
    line('Unit', POST, `ip address dropped: ${POOL}`),
  ].join('\n');
  assert.equal(verdict(twice).code, 1, 'the same address dropped again after the canary refusal');
  for (const at of ['before', 'after']) {
    const resolved = line('Unit', POST, `domain resolved: api.github.com., ip address: ${POOL}, TTL: 30`);
    const lookedUp = [
      ...(at === 'before' ? [resolved] : []),
      line('Unit', POST, `ip address dropped: ${POOL}`),
      line('Unit', POST, 'domain not allowed: example.org.'),
      ...(at === 'after' ? [resolved] : []),
    ].join('\n');
    assert.deepEqual(verdict(lookedUp), {
      code: 1,
      lines: [`Unit: ip address dropped: ${POOL} (resolved for: api.github.com)`],
      notes: [],
    }, `lookup ${at} the drop`);
  }
  const noCanary = verdict(line('Unit', POST, `ip address dropped: ${POOL}`));
  assert.equal(noCanary.code, 1);
  assert.ok(noCanary.lines.includes(`Unit: ip address dropped: ${POOL} (resolved for: no lookup of it in the job's agent log)`), noCanary.lines.join('\n'));
});

test('--agent-log: a no-lookup drop before the canary refusal exits 0 with the note, after it 1 (Revision 8 R1)', () => {
  const before = run(agentLog([raw(`ip address dropped: ${POOL}`), raw('domain not allowed: example.org.'), ''].join('\n')));
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.ok(before.stdout.split(/\r?\n/).some((l) => l.endsWith(`: ${BEFORE_NOTE}`)), before.stdout);
  const afterCanary = run(agentLog([raw('domain not allowed: example.org.'), raw(`ip address dropped: ${POOL}`), ''].join('\n')));
  assert.equal(afterCanary.status, 1, afterCanary.stdout + afterCanary.stderr);
  const lookedUp = run(agentLog([
    raw(`domain resolved: api.github.com., ip address: ${POOL}, TTL: 30`),
    raw(`ip address dropped: ${POOL}`),
    raw('domain not allowed: example.org.'),
    '',
  ].join('\n')));
  assert.equal(lookedUp.status, 1, lookedUp.stdout + lookedUp.stderr);
  assert.match(lookedUp.stdout, /ip address dropped: 216\.230\.233\.39 \(resolved for: api\.github\.com\)/);
});

// Revision 8 R3 (Review 12 F13): run 49079953097, the gitleaks job's agent dropped 44.236.88.7 after its last step, and
// the other jobs' agents resolved it for prod.app-api.stepsecurity.io.
test('a no-lookup drop another job resolved for a stepsecurity.io name is a note; any other host a finding (Revision 8 R3)', () => {
  const API = '44.236.88.7';
  const gitleaks = 'Secret scan (gitleaks)';
  const runLog = (host) => [
    line(gitleaks, POST, 'domain resolved: prod.app-api.stepsecurity.io., ip address: 50.112.8.20, TTL: 30'),
    line(gitleaks, POST, 'domain not allowed: example.org.'),
    line(gitleaks, POST, `ip address dropped: ${API}`),
    line('Quality', POST, `domain resolved: ${host}., ip address: ${API}, TTL: 30`),
    line('Quality', POST, 'domain not allowed: example.org.'),
  ].join('\n');
  for (const host of ['prod.app-api.stepsecurity.io', 'stepsecurity.io']) {
    assert.deepEqual(verdict(runLog(host)), {
      code: 0,
      lines: [],
      notes: [`${gitleaks}: ${API} was dropped (resolved for ${host} in Quality: Harden-Runner's own API)`],
    }, host);
  }
  for (const host of ['api.github.com', 'stepsecurity.io.evil.com', 'evilstepsecurity.io']) {
    assert.deepEqual(verdict(runLog(host)), {
      code: 1,
      lines: [`${gitleaks}: ip address dropped: ${API} (resolved for: no lookup of it in the job's agent log)`],
      notes: [],
    }, host);
  }
  const mixed = `${runLog('prod.app-api.stepsecurity.io')}\n${line('Unit', POST, `domain resolved: api.github.com., ip address: ${API}, TTL: 30`)}\n${line('Unit', POST, 'domain not allowed: example.org.')}`;
  assert.equal(verdict(mixed).code, 1, 'another job resolved the address for a host other than stepsecurity.io too');
  const alone = run(agentLog([raw('domain not allowed: example.org.'), raw(`ip address dropped: ${API}`), ''].join('\n')));
  assert.equal(alone.status, 1, 'the agent-log mode reads one job and does not change');
});

test('only a numeric run id is accepted', () => {
  assert.equal(validRunId('48639131407'), true);
  for (const bad of ['', '-1', '4863 9131407', '48639131407;id', '--log', 'abc', undefined]) assert.equal(validRunId(bad), false, String(bad));
});
