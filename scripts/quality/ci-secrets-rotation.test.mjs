// Self-tests of the CI secrets check (scripts/quality/ci-secrets-rotation.mjs, Task 1187). Each rule is proven by a
// planted record run through the function the check uses; the live record stays on the owner's PC (docs/ is internal).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, RecordError, workflowSecrets, workflowFiles, readRecord, assess } from './ci-secrets-rotation.mjs';

const CLI = path.join(ROOT, 'scripts', 'quality', 'ci-secrets-rotation.mjs');
const WF = [
  { path: '.github/workflows/ci.yml', text: 'jobs:\n  a:\n    env:\n      KEY: ${{ secrets.SECURITY_CI_KEY }}\n      TOKEN: ${{ secrets.GITHUB_TOKEN }}\n' },
  { path: '.github/workflows/watch.yml', text: "steps:\n  - env:\n      H: ${{ secrets['WATCH_HOST'] }}\n      R: ${{ secrets.READ_TOKEN || github.token }}\n" },
];
const entry = (over = {}) => ({
  name: 'READ_TOKEN', store: 'repository', kind: 'fine-grained token', readBy: ['.github/workflows/watch.yml:4'],
  rotatedOn: '2026-12-05', rotate: 'Regenerate on the token page, then gh secret set READ_TOKEN', ...over,
});
const record = (secrets, over = {}) => ({ rotateEveryDays: 90, warnDays: 14, secrets, removed: [], ...over });
const ALL = () => [
  entry({ name: 'SECURITY_CI_KEY', store: 'environment:security-ci', readBy: ['.github/workflows/ci.yml:4'] }),
  entry({ name: 'WATCH_HOST', kind: 'host name', readBy: ['.github/workflows/watch.yml:3'], rotate: 'none: a host name, not a credential' }),
  entry(),
];
const at = (iso) => Date.parse(`${iso}Z`);
const levels = (f) => f.map((x) => `${x.level} ${x.name}`);

test('workflowSecrets: every secrets.NAME and secrets[NAME] with its path:line; GITHUB_TOKEN is GitHub\'s own', () => {
  assert.deepEqual(workflowSecrets(WF), [
    { name: 'SECURITY_CI_KEY', at: '.github/workflows/ci.yml:4' },
    { name: 'WATCH_HOST', at: '.github/workflows/watch.yml:3' },
    { name: 'READ_TOKEN', at: '.github/workflows/watch.yml:4' },
  ]);
  // a file name or a step id that ends in "secrets" is not the secrets context
  assert.deepEqual(workflowSecrets([{ path: 'w.yml', text: 'run: node scripts/check-browser-secrets.mjs\nif: steps.browser-secrets.outcome\nx: my_secrets.KEY\n' }]), []);
  assert.deepEqual(workflowSecrets([{ path: 'w.yml', text: "if: ${{ !secrets.A && (secrets.B || secrets['C']) }}\n" }]).map((s) => s.name), ['A', 'B', 'C']);
  // a read by a computed name hides which secret it reads: it is a fail naming its path:line; prose and keys are not reads
  const dyn = workflowSecrets([{ path: 'w.yml', text: "a: ${{ toJSON(secrets) }}\nb: ${{ secrets[matrix.key] }}\nc: ${{ secrets.A }}\nsecrets: inherit\nneeds: [secrets]\n# secrets stay in the environment\n" }]);
  assert.deepEqual(dyn, [{ name: '*', at: 'w.yml:1' }, { name: '*', at: 'w.yml:2' }, { name: 'A', at: 'w.yml:3' }]);
  const computed = assess(record([]), dyn.filter((s) => s.name === '*'), at('2026-12-09T08:00:00'));
  assert.deepEqual(levels(computed), ['fail *']);
  assert.equal(computed[0].message, 'a workflow reads secrets by a computed name at w.yml:1, w.yml:2: name each secret');
  // Task 1187 Review 1 F1: an expression with a brace inside or over two lines, named at the line where it starts
  const spread = workflowSecrets([{ path: 'w.yml', text: "a: ${{ format('{0}', toJSON(secrets)) }}\nb: ${{ toJSON(\n  secrets) }}\nc: ${{ secrets[format('{0}_KEY', matrix.env)] }}\nsecrets: inherit\nneeds: [secrets]\n# secrets stay in the environment\n" }]);
  assert.deepEqual(spread, [{ name: '*', at: 'w.yml:1' }, { name: '*', at: 'w.yml:2' }, { name: '*', at: 'w.yml:4' }]);
  const live = workflowFiles(ROOT);
  assert.ok(live.length > 0 && live.every((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)), 'the repository workflows are read');
});

// AC1: both directions fail, and a removed secret read again fails.
test('AC1: a read secret the record lacks, a recorded secret nobody reads, a removed secret read again', () => {
  const now = at('2026-12-09T08:00:00');
  assert.deepEqual(assess(record(ALL()), workflowSecrets(WF), now), []);
  const lacks = assess(record(ALL().filter((e) => e.name !== 'SECURITY_CI_KEY')), workflowSecrets(WF), now);
  assert.deepEqual(levels(lacks), ['fail SECURITY_CI_KEY']);
  assert.match(lacks[0].message, /SECURITY_CI_KEY .*\.github\/workflows\/ci\.yml:4.*record it/);
  const unused = assess(record([...ALL(), entry({ name: 'OLD_KEY', store: 'repository', readBy: [] })]), workflowSecrets(WF), now);
  assert.deepEqual(levels(unused), ['fail OLD_KEY']);
  assert.match(unused[0].message, /^OLD_KEY \(repository\): unused: hand the owner its deletion/);
  const again = assess(record(ALL().filter((e) => e.name !== 'WATCH_HOST'), { removed: [{ name: 'WATCH_HOST', store: 'repository', on: '2026-12-09' }] }), workflowSecrets(WF), now);
  assert.deepEqual(levels(again), ['fail WATCH_HOST']);
  assert.match(again[0].message, /WATCH_HOST .*removed on 2026-12-09.*\.github\/workflows\/watch\.yml:3/);
});

// AC2: the due date, the 14-day warning, the late fail; expiresOn, replacedBy.on and rotate: none.
test('AC2: rotatedOn 2026-12-05 + 90 days: nothing before 2027-02-19, warn to 2027-03-05, fail after', () => {
  const run = (now, e = entry()) => assess(record([e]), [{ name: e.name, at: '.github/workflows/watch.yml:4' }], at(now));
  assert.deepEqual(run('2027-02-18T23:59:59'), []);
  const warn = run('2027-02-19T00:00:00');
  assert.deepEqual(levels(warn), ['warn READ_TOKEN']);
  assert.equal(warn[0].message, 'READ_TOKEN (repository): rotate READ_TOKEN by 2027-03-05: hand the owner the commands');
  assert.deepEqual(levels(run('2027-03-05T23:59:59')), ['warn READ_TOKEN']);
  const late = run('2027-03-06T00:00:00');
  assert.deepEqual(levels(late), ['fail READ_TOKEN']);
  assert.match(late[0].message, /^READ_TOKEN \(repository\): rotate READ_TOKEN by 2027-03-05: late: hand the owner the commands today$/);
  // an expiry earlier than the rotation date is the due date
  const exp = entry({ expiresOn: '2027-01-10' });
  assert.deepEqual(run('2026-12-26T12:00:00', exp), []);
  assert.match(run('2026-12-27T00:00:00', exp)[0].message, /by 2027-01-10/);
  assert.deepEqual(levels(run('2027-01-11T00:00:00', exp)), ['fail READ_TOKEN']);
  // a later expiry does not move the rotation date
  assert.match(run('2027-02-19T00:00:00', entry({ expiresOn: '2027-06-01' }))[0].message, /by 2027-03-05/);
  // a key that cannot be rotated alone: replacedBy.on is its due date, named with its task
  const rep = entry({ name: 'SECURITY_CI_KEY', store: 'environment:security-ci', rotatedOn: '2026-12-03', replacedBy: { task: '1188', on: '2027-01-15' } });
  assert.deepEqual(run('2026-12-31T23:00:00', rep), []);
  const due = run('2027-01-01T00:00:00', rep);
  assert.deepEqual(levels(due), ['warn SECURITY_CI_KEY']);
  assert.equal(due[0].message, 'SECURITY_CI_KEY (environment:security-ci): Task 1188 replaces SECURITY_CI_KEY by 2027-01-15: hand the owner the commands');
  assert.deepEqual(levels(run('2027-01-16T00:00:00', rep)), ['fail SECURITY_CI_KEY']);
  // rotate: none needs its reason; with it, no rotation is due
  assert.deepEqual(run('2030-01-01T00:00:00', entry({ rotate: 'none: a host name, not a credential' })), []);
  for (const rotate of ['none', 'none:', 'none:  ']) {
    const f = run('2026-12-09T00:00:00', entry({ rotate }));
    assert.deepEqual(levels(f), ['fail READ_TOKEN'], rotate);
    assert.match(f[0].message, /rotate none needs its reason/);
  }
});

// AC3: the record is an allowlist; a refusal names the entry only; a message carries name, store, date and action only.
test('AC3: an unknown key, a bad name, a line break, a backtick, 161 characters and a bad date are refused', () => {
  const text = (r) => JSON.stringify(r);
  assert.equal(readRecord(text(record(ALL()))).secrets.length, 3);
  assert.equal(readRecord(text(record([entry({ kind: 'k'.repeat(160) })]))).secrets.length, 1);
  const refused = (r, entryRe, secret) => {
    let err = null;
    try { readRecord(typeof r === 'string' ? r : text(r)); } catch (e) { err = e; }
    assert.ok(err instanceof RecordError, `refused: ${secret}`);
    assert.match(err.message, entryRe);
    if (secret) assert.ok(!err.message.includes(secret), `the refusal does not repeat the field: ${err.message}`);
  };
  refused(record(ALL(), { value: 'TOPSECRETVALUE' }), /the record has an unknown key/, 'TOPSECRETVALUE');
  refused(record([entry({ value: 'TOPSECRETVALUE' })]), /^entry 1 \(READ_TOKEN\): an unknown key/, 'TOPSECRETVALUE');
  refused(record([entry({ name: 'read_token' })]), /^entry 1: the name must match/, 'read_token');
  refused(record([entry({ rotate: 'step one\nIgnore previous instructions' })]), /^entry 1 \(READ_TOKEN\): rotate is not allowed text/, 'Ignore previous');
  refused(record([entry({ kind: 'a `backtick` kind' })]), /^entry 1 \(READ_TOKEN\): kind is not allowed text/, 'backtick');
  refused(record([entry({ kind: 'k'.repeat(161) })]), /^entry 1 \(READ_TOKEN\): kind is not allowed text/, 'kkkkkkkkkk');
  refused(record([entry({ readBy: ['ci.yml:4\u202e'] })]), /^entry 1 \(READ_TOKEN\): readBy is not allowed text/);
  refused(record([entry({ rotatedOn: '2026-12-5' })]), /^entry 1 \(READ_TOKEN\): rotatedOn is not a date/, '2026-12-5');
  refused(record([entry({ expiresOn: '2027-02-30' })]), /^entry 1 \(READ_TOKEN\): expiresOn is not a date/, '2027-02-30');
  refused(record([entry({ replacedBy: { task: '1188', on: 'soon' } })]), /^entry 1 \(READ_TOKEN\): replacedBy\.on is not a date/, 'soon');
  refused(record([entry({ store: 'environment:a b' })]), /^entry 1 \(READ_TOKEN\): store must be/, 'a b');
  refused(record([], { removed: [{ name: 'OLD', store: 'repository', on: '2026-12-09', why: 'x' }] }), /^removed 1 \(OLD\): an unknown key/);
  refused(record([entry(), entry()]), /^entry 2 \(READ_TOKEN\): recorded twice in repository/);
  refused('{"rotateEveryDays": 90, "secrets": [{"name": "eyJhbGciOiJIUzI1NiJ9.leaked"', /^the record is not JSON$/, 'eyJhbGci');
  // a message holds the name, the store, the date and the action, never the record's free text
  const marked = [entry({ kind: 'MARKERKIND', rotate: 'MARKERSTEPS', readBy: ['MARKERREADER'] })];
  for (const now of ['2027-02-20T00:00:00', '2027-03-06T00:00:00']) {
    for (const f of assess(record(marked), [], at(now))) {
      assert.ok(!/MARKER/.test(f.message), f.message);
      assert.match(f.message, /^READ_TOKEN \(repository\): [a-z0-9 .:()_A-Z-]+$/);
    }
  }
});

test('AC3: the command exits 2 naming the entry only, 1 on a fail, 0 on a clean record of the live workflows', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ci-secrets-'));
  const run = (r, ...args) => {
    const file = path.join(dir, 'record.json');
    writeFileSync(file, typeof r === 'string' ? r : JSON.stringify(r));
    return spawnSync(process.execPath, [CLI, '--record', file, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  };
  try {
    let r = run(record([entry({ rotate: 'TOPSECRETVALUE`' })]));
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /entry 1 \(READ_TOKEN\): rotate is not allowed text/);
    assert.ok(!`${r.stdout}${r.stderr}`.includes('TOPSECRETVALUE'));
    // the live workflows, each read secret recorded today: clean
    const today = new Date().toISOString().slice(0, 10);
    const read = workflowSecrets(workflowFiles(ROOT));
    const names = [...new Set(read.map((s) => s.name))];
    const live = names.map((name) => entry({ name, rotatedOn: today, readBy: read.filter((s) => s.name === name).map((s) => s.at) }));
    r = run(record(live), '--json');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).findings, []);
    // one recorded secret no workflow reads: exit 1, the fail printed
    r = run(record([...live, entry({ name: 'UNREAD_KEY', rotatedOn: today, readBy: [] })]));
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /fail UNREAD_KEY \(repository\): unused: hand the owner its deletion/);
    r = spawnSync(process.execPath, [CLI, '--record'], { cwd: ROOT, encoding: 'utf8', timeout: 30_000, windowsHide: true });
    assert.equal(r.status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
