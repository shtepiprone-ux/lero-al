// node --test scripts/quality/harden-runner-drops.test.mjs
// Task 1190 Revision 3 R4 (Review 4 F3): `harden-runner-drops.mjs <run-id>` exits 1 when a job's agent log holds
// `ip address dropped: <ip>` for an address no example.org lookup returned, naming the job, the address and the host
// it was resolved for. Planted: a run log with such a line, and one with only the canary's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('an empty log, or one with no job line, gives the usage and gh error code 2', () => {
  for (const log of ['', '\n\n', 'no tab here\n']) assert.equal(verdict(log).code, 2, JSON.stringify(log));
});

test('only a numeric run id is accepted', () => {
  assert.equal(validRunId('48639131407'), true);
  for (const bad of ['', '-1', '4863 9131407', '48639131407;id', '--log', 'abc', undefined]) assert.equal(validRunId(bad), false, String(bad));
});
