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
// Task 1231 (run 50462460575): `--agent-log <path> --run-check-follows` leaves exactly one kind of item to `CI Required`, a
// no-lookup drop after the canary refusal (AC1); `--run-jobs <run-id> --agent-log <path>` gives the whole-run verdict of
// every job's log with the own agent log as `CI Required` (AC2); `--lookups-from-workflow <file>` adds the stepsecurity.io
// lookups of the latest completed run of that workflow on `main` (AC5).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentLogVerdict, drops, runJobsCheck, runJobsVerdict, SINKHOLE, validRunId, validWorkflowFile, verdict } from './harden-runner-drops.mjs';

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

// Task 1231 (run 50462460575 of pull request #37). Jobs 155704942216 (Change report) and 155704942119 (Storybook build):
// each resolved prod.app-api.stepsecurity.io to ONE address and dropped the other one, which the other job resolved.
const API_HOST = 'prod.app-api.stepsecurity.io';
const A_CHANGE = '44.236.88.7';
const A_STORY = '44.242.103.227';
const CANARY_LINES = ['domain not allowed: example.org.', `ip address dropped: ${SINKHOLE}`];
const NO_LOOKUP = "no lookup of it in the job's agent log";
const runArgs = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const joblog = (...texts) => `${texts.map((t) => `2026-12-19T07:57:04.1234567Z Sat, 19 Dec 2026 07:57:04 GMT:${t}`).join('\n')}\n`;
const rawlog = (...texts) => `${texts.map(raw).join('\n')}\n`;
const apiLookup = (ip) => `domain resolved: ${API_HOST}., ip address: ${ip}, TTL: 30`;
const job = (id, name, status = 'completed', conclusion = 'success') => ({ id, name, status, conclusion });
const TEXTS = {
  'Change report': [apiLookup(A_CHANGE), ...CANARY_LINES, `ip address dropped: ${A_STORY}`],
  'Storybook build': [apiLookup(A_STORY), ...CANARY_LINES, `ip address dropped: ${A_CHANGE}`],
  'CI Required': CANARY_LINES,
};

// AC1
test('--run-check-follows: a no-lookup drop after the canary refusal is a note for CI Required; without the option it is a finding (Task 1231 AC1)', () => {
  const text = rawlog(...CANARY_LINES, `ip address dropped: ${A_CHANGE}`);
  const note = `job: ${A_CHANGE} was dropped after the canary refusal (no lookup of it in the job's agent log); left to CI Required, which judges it across the run`;
  assert.deepEqual(agentLogVerdict(text, 'job', { runCheckFollows: true }), { code: 0, lines: [], notes: [note] });
  for (const options of [undefined, {}, { runCheckFollows: false }]) {
    assert.deepEqual(agentLogVerdict(text, 'job', options), {
      code: 1,
      lines: [`job: ip address dropped: ${A_CHANGE} (resolved for: ${NO_LOOKUP})`],
      notes: [],
    }, JSON.stringify(options));
  }
  const file = agentLog(text);
  const cli = runArgs('--agent-log', file, '--run-check-follows');
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.ok(cli.stdout.includes('left to CI Required'), cli.stdout);
  assert.equal(runArgs('--agent-log', file).status, 1, 'without the option today\'s verdict');
});

test('--run-check-follows: every other finding stays (a looked-up drop, a DNS refusal, no canary, a revert, the one drop left plus a refusal)', () => {
  const follows = (...texts) => runArgs('--agent-log', agentLog(rawlog(...texts)), '--run-check-follows');
  const lookedUp = follows('domain resolved: images.unsplash.com., ip address: 151.101.2.208, TTL: 30', ...CANARY_LINES, 'ip address dropped: 151.101.2.208');
  assert.equal(lookedUp.status, 1, lookedUp.stdout + lookedUp.stderr);
  assert.match(lookedUp.stdout, /ip address dropped: 151\.101\.2\.208 \(resolved for: images\.unsplash\.com\)/);
  const dns = follows('domain not allowed: example.org.', 'domain not allowed: storybook.js.org.');
  assert.equal(dns.status, 1, dns.stdout + dns.stderr);
  assert.match(dns.stdout, /domain not allowed: storybook\.js\.org/);
  const noCanary = follows('domain resolved: github.com., ip address: 140.82.113.3, TTL: 30');
  assert.equal(noCanary.status, 1, noCanary.stdout + noCanary.stderr);
  const dropNoCanary = follows(`ip address dropped: ${A_CHANGE}`);
  assert.equal(dropNoCanary.status, 1, 'a no-lookup drop in a job with no canary refusal is not left to the run check');
  assert.match(dropNoCanary.stdout, /no agent log with the canary refusal/);
  assert.match(dropNoCanary.stdout, /ip address dropped: 44\.236\.88\.7 \(resolved for: no lookup of it in the job's agent log\)/, 'the drop itself stays a finding');
  assert.doesNotMatch(dropNoCanary.stdout, /left to CI Required/);
  const reverted = follows('domain not allowed: example.org.', `ip address dropped: ${A_CHANGE}`, 'Reverted changes');
  assert.equal(reverted.status, 1, reverted.stdout + reverted.stderr);
  assert.match(reverted.stdout, /: the agent reverted its changes: egress was not blocked$/m);
  const both = follows(...CANARY_LINES, `ip address dropped: ${A_CHANGE}`, 'domain not allowed: telemetry.nextjs.org.');
  assert.equal(both.status, 1, both.stdout + both.stderr);
  assert.match(both.stdout, /domain not allowed: telemetry\.nextjs\.org/);
  assert.ok(both.stdout.includes('left to CI Required'), 'the drop is still a note');
  const time = follows('ip address dropped: 169.254.169.123', ...CANARY_LINES);
  assert.equal(time.status, 0, time.stdout + time.stderr);
  assert.match(time.stdout, /the time service 169\.254\.169\.123 was dropped/);
  assert.doesNotMatch(time.stdout, /left to CI Required/);
  const early = follows(`ip address dropped: ${POOL}`, ...CANARY_LINES);
  assert.equal(early.status, 0, early.stdout + early.stderr);
  assert.doesNotMatch(early.stdout, /left to CI Required/);
});

test('--run-check-follows: an empty file, a missing file and one with no agent line exit 2', () => {
  for (const [label, file] of [['empty', agentLog('')], ['missing', agentLog(undefined)], ['hello world', agentLog('hello world\n')]]) {
    assert.equal(runArgs('--agent-log', file, '--run-check-follows').status, 2, label);
  }
  assert.deepEqual(agentLogVerdict('', 'job', { runCheckFollows: true }).code, 2);
});

// AC2: the run form, on planted job logs and with no `gh`.
const NAMES = Object.keys(TEXTS).filter((name) => name !== 'CI Required');
function whole({ jobs, logs = Object.fromEntries(NAMES.map((n, i) => [i + 1, joblog(...TEXTS[n])])), own = rawlog(...TEXTS['CI Required']) } = {}) {
  const listed = jobs ?? NAMES.map((n, i) => job(i + 1, n));
  const reads = [];
  const result = runJobsVerdict({
    jobs: listed,
    readLog: (j) => {
      reads.push(j.name);
      if (!(j.id in logs)) throw new Error(`gh: HTTP 404 (job ${j.id})`);
      return logs[j.id];
    },
    ownText: own,
  });
  return { ...result, reads };
}

test('the run form: the other job\'s lookup for prod.app-api.stepsecurity.io explains each drop, the whole-run verdict agrees (AC2)', () => {
  const ok = whole();
  assert.equal(ok.code, 0, ok.lines.join('\n'));
  assert.deepEqual(ok.lines, []);
  assert.deepEqual(ok.notes, [
    `Change report: ${A_STORY} was dropped (resolved for ${API_HOST} in Storybook build: Harden-Runner's own API)`,
    `Storybook build: ${A_CHANGE} was dropped (resolved for ${API_HOST} in Change report: Harden-Runner's own API)`,
  ]);
  assert.deepEqual(ok.read, NAMES);
  const wholeRun = Object.entries(TEXTS).flatMap(([name, texts]) => texts.map((t) => line(name, '-', t))).join('\n');
  assert.deepEqual({ code: ok.code, lines: ok.lines, notes: ok.notes }, verdict(wholeRun));
});

test('the run form: 1 when no job looked the address up, when the host is another or mixed, and for the own log\'s unexplained drop (AC2)', () => {
  const nobody = whole({ logs: { 1: joblog(apiLookup(A_CHANGE), ...CANARY_LINES, 'ip address dropped: 203.0.113.9'), 2: joblog(apiLookup(A_STORY), ...CANARY_LINES) } });
  assert.deepEqual({ code: nobody.code, lines: nobody.lines }, { code: 1, lines: [`Change report: ip address dropped: 203.0.113.9 (resolved for: ${NO_LOOKUP})`] });
  for (const lookup of ['domain resolved: api.github.com., ip address: 44.242.103.227, TTL: 30', 'domain resolved: stepsecurity.io.evil.com., ip address: 44.242.103.227, TTL: 30']) {
    const other = whole({ logs: { 1: joblog(apiLookup(A_CHANGE), ...CANARY_LINES, `ip address dropped: ${A_STORY}`), 2: joblog(lookup, ...CANARY_LINES) } });
    assert.deepEqual({ code: other.code, lines: other.lines }, { code: 1, lines: [`Change report: ip address dropped: ${A_STORY} (resolved for: ${NO_LOOKUP})`] }, lookup);
  }
  const mixed = whole({ logs: { 1: joblog(...TEXTS['Change report']), 2: joblog(apiLookup(A_STORY), 'domain resolved: api.github.com., ip address: 44.242.103.227, TTL: 30', ...CANARY_LINES) } });
  assert.equal(mixed.code, 1, 'one other job resolved it for a host other than stepsecurity.io too');
  const ownUnexplained = whole({ own: rawlog(...CANARY_LINES, 'ip address dropped: 203.0.113.9') });
  assert.deepEqual({ code: ownUnexplained.code, lines: ownUnexplained.lines }, { code: 1, lines: [`CI Required: ip address dropped: 203.0.113.9 (resolved for: ${NO_LOOKUP})`] });
  const ownExplained = whole({ own: rawlog(...CANARY_LINES, `ip address dropped: ${A_CHANGE}`) });
  assert.equal(ownExplained.code, 0, ownExplained.lines.join('\n'));
  assert.ok(ownExplained.notes.includes(`CI Required: ${A_CHANGE} was dropped (resolved for ${API_HOST} in Change report: Harden-Runner's own API)`), ownExplained.notes.join('\n'));
  const noCanary = whole({ logs: { 1: joblog(...TEXTS['Change report']), 2: joblog(apiLookup(A_STORY)) } });
  assert.deepEqual(noCanary.lines, ['Storybook build: no agent log with the canary refusal']);
  assert.equal(noCanary.code, 1);
  const ownNoCanary = whole({ own: rawlog('ip address dropped: 169.254.169.123') });
  assert.deepEqual(ownNoCanary.lines, ['CI Required: no agent log with the canary refusal']);
  const reverted = whole({ logs: { 1: joblog(...TEXTS['Change report'], 'Reverted changes'), 2: joblog(...TEXTS['Storybook build']) } });
  assert.deepEqual(reverted.lines, ['Change report: the agent reverted its changes: egress was not blocked']);
});

test('the run form: only a completed job that was not skipped is read, the own job is its agent log (AC2)', () => {
  const jobs = [
    job(1, 'Change report'),
    job(2, 'Storybook build'),
    job(3, 'Unit and component tests', 'completed', 'failure'),
    job(4, 'Click-shield', 'completed', 'skipped'),
    job(5, 'Authz', 'in_progress', null),
    job(6, 'CI Required', 'in_progress', null),
    job(7, 'Queued', 'queued', null),
  ];
  const result = whole({ jobs, logs: { 1: joblog(...TEXTS['Change report']), 2: joblog(...TEXTS['Storybook build']), 3: joblog(...CANARY_LINES) } });
  assert.equal(result.code, 0, result.lines.join('\n'));
  assert.deepEqual(result.reads, ['Change report', 'Storybook build', 'Unit and component tests']);
  assert.deepEqual(result.read, ['Change report', 'Storybook build', 'Unit and component tests']);
});

test('the run form: 2 for no job to read, a gh error, an unread log, an own log with no agent line and a malformed job list (AC2, I9)', () => {
  const code = (result, why) => {
    assert.equal(result.code, 2, `${why}: ${result.lines.join('\n')}`);
    assert.equal(result.lines.length, 1, why);
    assert.match(result.lines[0], /^harden-runner-drops: /, why);
  };
  code(whole({ jobs: [] }), 'an empty jobs list');
  code(whole({ jobs: [job(4, 'Click-shield', 'completed', 'skipped'), job(5, 'Authz', 'in_progress', null)] }), 'no job left to read');
  const gone = whole({ logs: { 1: joblog(...TEXTS['Change report']) } });
  code(gone, 'a gh error on the log of job 2');
  assert.match(gone.lines[0], /Storybook build/);
  for (const [why, text] of [['empty', ''], ['blank', '  \n\n'], ['undefined', undefined], ['a number', 7]]) {
    code(whole({ logs: { 1: joblog(...TEXTS['Change report']), 2: text } }), `an unread log: ${why}`);
  }
  for (const [why, own] of [['empty', ''], ['no agent line', 'hello world\n'], ['null', null]]) code(whole({ own }), `the own log: ${why}`);
  for (const [why, jobs] of [
    ['not an array', { jobs: [] }],
    ['no id', [{ name: 'Change report', status: 'completed', conclusion: 'success' }]],
    ['a string id', [job('1', 'Change report')]],
    ['no name', [{ id: 1, status: 'completed', conclusion: 'success' }]],
    ['an empty name', [job(1, '')]],
    ['a name with a tab', [job(1, 'a\tb')]],
    ['no status', [{ id: 1, name: 'Change report', conclusion: 'success' }]],
    ['an unread entry without an id', [job(1, 'Change report'), { name: 'Authz', status: 'in_progress' }]],
    ['null', [null]],
    ['one name twice', [job(1, 'Change report'), job(2, 'Change report')]],
  ]) code(whole({ jobs }), `a malformed job list: ${why}`);
});

// `gh api` is a function argument: the arguments it gets, and what it answers, are planted.
const RUN = '50462460575';
const JOBS_URL = (id) => `repos/{owner}/{repo}/actions/runs/${id}/jobs?filter=latest&per_page=100`;
const LOG_URL = (id) => `repos/{owner}/{repo}/actions/jobs/${id}/logs`;
const WORKFLOW_URL = 'repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=1';
function fakeGh(table) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const answer = table[args.find((a) => a.startsWith('repos/'))];
    if (answer === undefined) throw new Error('gh: HTTP 404');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { gh, calls };
}
const pages = (...pageJobs) => JSON.stringify(pageJobs.map((jobs) => ({ total_count: jobs.length, jobs })));
const ownOk = rawlog(...TEXTS['CI Required']);

test('runJobsCheck: lists the latest jobs of the run with --paginate --slurp, reads each log with --allow-escape-sequences (AC2)', () => {
  const { gh, calls } = fakeGh({
    [JOBS_URL(RUN)]: pages([job(1, 'Change report')], [job(2, 'Storybook build'), job(3, 'Click-shield', 'completed', 'skipped')]),
    [LOG_URL(1)]: joblog(...TEXTS['Change report']),
    [LOG_URL(2)]: joblog(...TEXTS['Storybook build']),
  });
  const result = runJobsCheck({ runId: RUN, ownText: ownOk, gh });
  assert.equal(result.code, 0, result.lines.join('\n'));
  assert.deepEqual(result.read, ['Change report', 'Storybook build']);
  assert.deepEqual(calls, [
    [JOBS_URL(RUN), '--paginate', '--slurp'],
    ['--allow-escape-sequences', LOG_URL(1)],
    ['--allow-escape-sequences', LOG_URL(2)],
  ]);
});

test('runJobsCheck: 2 for a bad run id, a gh error, an answer that is not the jobs list, an unread log and an own log with no agent line (AC2, I9)', () => {
  const good = { [JOBS_URL(RUN)]: pages([job(1, 'Change report'), job(2, 'Storybook build')]), [LOG_URL(1)]: joblog(...TEXTS['Change report']), [LOG_URL(2)]: joblog(...TEXTS['Storybook build']) };
  const code = (table, why, ownText = ownOk, runId = RUN) => {
    const { gh, calls } = fakeGh(table);
    const result = runJobsCheck({ runId, ownText, gh });
    assert.equal(result.code, 2, `${why}: ${result.lines.join('\n')}`);
    return calls;
  };
  assert.deepEqual(code(good, 'a run id with a shell word', ownOk, '1; id'), [], 'no gh call for a bad run id');
  code({}, 'gh fails on the jobs list');
  code({ ...good, [JOBS_URL(RUN)]: new Error('gh: HTTP 403') }, 'gh refuses the token');
  for (const [why, answer] of [['not JSON', 'not json'], ['an empty answer', ''], ['an object', '{}'], ['no jobs key', '[{"total_count":0}]'], ['jobs not an array', '[{"jobs":{}}]'], ['an empty jobs list', pages([])]]) {
    code({ ...good, [JOBS_URL(RUN)]: answer }, why);
  }
  code({ ...good, [LOG_URL(2)]: undefined }, 'the log of job 2 is not found');
  code({ ...good, [LOG_URL(2)]: '' }, 'the log of job 2 is empty');
  assert.deepEqual(code(good, 'the own log has no agent line', 'no agent line\n'), [], 'the own log is read before any gh call');
});

// AC5: the daily workflow has one job of its own; `ci.yml`'s latest completed run on `main` gives the lookups.
const DAILY = 'Dependency audit (high and critical block)';
const LOOKUP_RUN = 777;
const lookupTable = (ciLogs) => ({
  [WORKFLOW_URL]: JSON.stringify({ total_count: 1, workflow_runs: [{ id: LOOKUP_RUN, status: 'completed' }] }),
  [JOBS_URL(RUN)]: pages([job(10, DAILY)]),
  [LOG_URL(10)]: joblog(...CANARY_LINES, `ip address dropped: ${A_STORY}`),
  [JOBS_URL(LOOKUP_RUN)]: pages([job(21, DAILY), job(22, 'Change report'), job(23, 'Click-shield', 'completed', 'skipped')]),
  [LOG_URL(21)]: ciLogs[21],
  [LOG_URL(22)]: ciLogs[22],
});
const CI_LOGS = { 21: joblog(apiLookup(A_STORY), ...CANARY_LINES), 22: joblog(...TEXTS['Change report']) };
const withLookups = (table, ownText = ownOk) => {
  const { gh, calls } = fakeGh(table);
  return { ...runJobsCheck({ runId: RUN, ownText, gh, lookupsFrom: 'ci.yml' }), calls };
};

test('--lookups-from-workflow: a stepsecurity.io lookup of the latest completed ci.yml run on main explains a no-lookup drop and nothing else does (AC5)', () => {
  const ok = withLookups(lookupTable(CI_LOGS));
  assert.equal(ok.code, 0, ok.lines.join('\n'));
  assert.deepEqual(ok.notes, [`${DAILY}: ${A_STORY} was dropped (resolved for ${API_HOST} in ci.yml run ${LOOKUP_RUN}: ${DAILY}: Harden-Runner's own API)`]);
  assert.deepEqual(ok.read, [DAILY]);
  assert.ok(ok.calls.some((args) => args.length === 1 && args[0] === WORKFLOW_URL), 'the latest completed run of ci.yml on main was asked for');
  // without the option the same daily run has no lookup of the address
  const { gh } = fakeGh(lookupTable(CI_LOGS));
  const plain = runJobsCheck({ runId: RUN, ownText: ownOk, gh });
  assert.deepEqual({ code: plain.code, lines: plain.lines }, { code: 1, lines: [`${DAILY}: ip address dropped: ${A_STORY} (resolved for: ${NO_LOOKUP})`] });
  // another host, or a stepsecurity.io name together with another host
  for (const lookup of ['domain resolved: api.github.com., ip address: 44.242.103.227, TTL: 30', 'domain resolved: evilstepsecurity.io., ip address: 44.242.103.227, TTL: 30']) {
    const other = withLookups(lookupTable({ ...CI_LOGS, 21: joblog(lookup, ...CANARY_LINES) }));
    assert.deepEqual({ code: other.code, lines: other.lines }, { code: 1, lines: [`${DAILY}: ip address dropped: ${A_STORY} (resolved for: ${NO_LOOKUP})`] }, lookup);
  }
  const mixed = withLookups(lookupTable({ ...CI_LOGS, 22: joblog(apiLookup(A_CHANGE), 'domain resolved: api.github.com., ip address: 44.242.103.227, TTL: 30', ...CANARY_LINES) }));
  assert.equal(mixed.code, 1);
  // a looked-up drop of the daily job stays a finding although ci.yml resolved the address for stepsecurity.io
  const table = lookupTable(CI_LOGS);
  table[LOG_URL(10)] = joblog('domain resolved: example.net., ip address: 44.242.103.227, TTL: 30', ...CANARY_LINES, `ip address dropped: ${A_STORY}`);
  const lookedUp = withLookups(table);
  assert.deepEqual({ code: lookedUp.code, lines: lookedUp.lines }, { code: 1, lines: [`${DAILY}: ip address dropped: ${A_STORY} (resolved for: example.net)`] });
  // the own job of the daily workflow is named Run check, and its unexplained drop is a finding
  const own = withLookups(lookupTable(CI_LOGS), rawlog(...CANARY_LINES, 'ip address dropped: 203.0.113.9'));
  assert.deepEqual({ code: own.code, lines: own.lines }, { code: 1, lines: [`Run check: ip address dropped: 203.0.113.9 (resolved for: ${NO_LOOKUP})`] });
});

test('--lookups-from-workflow: the findings of the ci.yml run do not change the verdict; no completed run or an unread log of it exits 2 (AC5, I9)', () => {
  const broken = withLookups(lookupTable({ 21: joblog(apiLookup(A_STORY), 'Reverted changes'), 22: joblog('domain not allowed: telemetry.nextjs.org.', 'ip address dropped: 203.0.113.9') }));
  assert.equal(broken.code, 0, broken.lines.join('\n'));
  assert.deepEqual(broken.lines, []);
  const two = (table, why) => {
    const result = withLookups(table);
    assert.equal(result.code, 2, `${why}: ${result.lines.join('\n')}`);
  };
  const base = lookupTable(CI_LOGS);
  two({ ...base, [WORKFLOW_URL]: JSON.stringify({ total_count: 0, workflow_runs: [] }) }, 'no completed run');
  two({ ...base, [WORKFLOW_URL]: '{}' }, 'no workflow_runs');
  two({ ...base, [WORKFLOW_URL]: JSON.stringify({ workflow_runs: [{ status: 'completed' }] }) }, 'a run without an id');
  two({ ...base, [WORKFLOW_URL]: 'not json' }, 'not JSON');
  two({ ...base, [WORKFLOW_URL]: new Error('gh: HTTP 404') }, 'gh error');
  two({ ...base, [JOBS_URL(LOOKUP_RUN)]: pages([job(23, 'Click-shield', 'completed', 'skipped')]) }, 'no job of that run to read');
  two({ ...base, [LOG_URL(22)]: undefined }, 'a log of that run is not found');
  two({ ...base, [LOG_URL(22)]: '' }, 'a log of that run is empty');
  two({ ...base, [JOBS_URL(RUN)]: pages([]) }, 'no job of the daily run');
  const { gh, calls } = fakeGh(base);
  for (const bad of ['', '../ci.yml', 'ci.yml/runs', 'ci yml', 'ci.yml?x=1', 'ci', '.yml', 'ci.yml\n']) {
    calls.length = 0;
    const result = runJobsCheck({ runId: RUN, ownText: ownOk, gh, lookupsFrom: bad });
    assert.equal(result.code, 2, JSON.stringify(bad));
    assert.deepEqual(calls, [], `no gh call for ${JSON.stringify(bad)}`);
  }
});

test('only a plain workflow file name is accepted', () => {
  for (const ok of ['ci.yml', 'dependency-audit.yml', 'a.b-c_d.yaml']) assert.equal(validWorkflowFile(ok), true, ok);
  for (const bad of ['', '../ci.yml', 'ci.yml/runs', 'ci yml', 'ci.yml?x=1', 'ci', '.yml', 'ci.yml\n', '-ci.yml', undefined]) assert.equal(validWorkflowFile(bad), false, String(bad));
});

test('the command line: the three forms and nothing else; a usage error, an unread own log and a bad file exit 2 before any gh call', () => {
  const file = agentLog(rawlog(...CANARY_LINES));
  const usage = [
    ['--run-jobs'],
    ['--run-jobs', RUN],
    ['--run-jobs', RUN, '--agent-log'],
    ['--run-jobs', 'abc', '--agent-log', file],
    ['--run-jobs', '1;id', '--agent-log', file],
    ['--run-jobs', RUN, '--agent-log', file, '--run-check-follows'],
    ['--run-jobs', RUN, '--agent-log', file, '--lookups-from-workflow'],
    ['--run-jobs', RUN, '--agent-log', file, '--lookups-from-workflow', '../ci.yml'],
    ['--run-jobs', RUN, '--agent-log', file, '--lookups-from-workflow', 'ci.yml', 'extra'],
    ['--agent-log', file, '--lookups-from-workflow', 'ci.yml'],
    ['--agent-log', file, '--run-check-follows', '--run-check-follows'],
    ['--agent-log', file, '--run-check-follows', 'extra'],
    ['--run-check-follows'],
    ['--run-check-follows', '--agent-log', file],
    ['--lookups-from-workflow', 'ci.yml'],
  ];
  for (const args of usage) {
    const result = runArgs(...args);
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /usage: /, args.join(' '));
  }
  for (const [label, own, why] of [['empty', agentLog(''), /holds no agent line/], ['missing', agentLog(undefined), /cannot be read/], ['hello world', agentLog('hello world\n'), /holds no agent line/]]) {
    const result = runArgs('--run-jobs', RUN, '--agent-log', own);
    assert.equal(result.status, 2, label);
    assert.match(result.stderr, why, label);
  }
});
