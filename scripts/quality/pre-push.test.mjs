// Tests of scripts/quality/pre-push.mjs (owner, 2026-12-13: every CI failure a local run can reproduce is checked by it
// before a push). Every step of ci.yml is classified, each local step runs CI's command and pins CI's tool versions, and
// the CodeQL reader fails a new high result and an empty analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CODEQL_FAIL_AT, GITLEAKS, LOCAL, ROOT, codeqlFindings, gitFree, plan, readWorkflow, scratchRepository, stepKey } from './pre-push.mjs';

const wf = readWorkflow();
const steps = plan(wf);

test('every step of ci.yml is local, setup or runner, and no local entry names a step ci.yml lacks', () => {
  assert.deepEqual(steps.filter((s) => s.kind === 'unclassified').map((s) => s.key), []);
  const keys = new Set(steps.map((s) => s.key));
  assert.deepEqual(Object.keys(LOCAL).filter((k) => !keys.has(k)), []);
  // The failure classes of the red runs are local steps, not runner-only ones.
  for (const job of ['quality', 'unit', 'dependencies', 'change-report', 'sbom', 'codeql', 'secrets', 'workflows', 'storybook-build', 'homepage-grid', 'locale-leak']) {
    assert.ok(steps.some((s) => s.job === job && s.kind === 'local'), `${job} has a local step`);
  }
  assert.ok(steps.filter((s) => s.kind === 'runner').every((s) => s.why), 'every runner-only step names its reason');
});

test('each local step reproduces the text of its ci.yml step', () => {
  for (const s of steps.filter((x) => x.kind === 'local')) {
    const text = String(s.step.run ?? String(s.step.uses ?? '').replace(/@.*$/, ''));
    assert.ok(text.includes(LOCAL[s.key].ci), `${s.key}: ci.yml no longer runs ${LOCAL[s.key].ci}`);
  }
});

test('the local pins equal ci.yml: Node of every job, gitleaks version and sha256', () => {
  const nodes = new Set(steps.filter((s) => String(s.step.uses ?? '').startsWith('actions/setup-node@')).map((s) => String(s.step.with['node-version'])));
  assert.equal(nodes.size, 1, `one Node version in ci.yml: ${[...nodes]}`);
  const leaks = wf.jobs.secrets.steps.find((s) => s.env?.GITLEAKS_VERSION).env;
  assert.equal(leaks.GITLEAKS_VERSION, GITLEAKS.version);
  assert.equal(leaks.GITLEAKS_SHA256, GITLEAKS.linux.sha256, 'the linux pin is the one in ci.yml, so the Windows line is from the same checksums file');
  assert.match(GITLEAKS.win32.sha256, /^[0-9a-f]{64}$/);
});

test('a new step in ci.yml is reported, an empty or foreign workflow is refused', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pre-push-'));
  try {
    const extra = { ...wf, jobs: { ...wf.jobs, quality: { ...wf.jobs.quality, steps: [...wf.jobs.quality.steps, { name: 'A new gate', run: 'node scripts/new-gate.mjs' }] } } };
    assert.deepEqual(plan(extra).filter((s) => s.kind === 'unclassified').map((s) => s.key), ['quality :: A new gate']);
    for (const [name, body] of [['empty.yml', ''], ['foreign.yml', 'name: x\non: push\n'], ['nojobs.yml', 'jobs: {}\n']]) {
      writeFileSync(path.join(dir, name), body);
      assert.throws(() => readWorkflow(path.join(dir, name)), /no jobs/, name);
    }
    assert.throws(() => plan({ jobs: { a: { steps: [] } } }), /no steps/);
    assert.equal(stepKey('j', { uses: 'actions/checkout@abc' }), 'j :: actions/checkout');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const git = (args, opts = {}) => spawnSync('git', args, { encoding: 'utf8', windowsHide: true, ...opts });

test('no Git variable reaches a step, so a test\'s `git init` writes only its own folder (the run of 2026-12-13)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pre-push-git-'));
  try {
    // A decoy in place of this repository: the variables of the first run pointed at it.
    assert.equal(git(['init', '-q', path.join(dir, 'decoy')]).status, 0);
    const pointed = { ...process.env, GIT_DIR: path.join(dir, 'decoy', '.git'), GIT_WORK_TREE: path.join(dir, 'tree'), GIT_INDEX_FILE: 'x' }; // git-env-decoy: the decoy repository this test created, never this one
    const env = gitFree(pointed);
    assert.deepEqual(Object.keys(env).filter((k) => /^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(k)), []);
    assert.equal(git(['init', '-q', path.join(dir, 'test-repo')], { env }).status, 0);
    assert.ok(existsSync(path.join(dir, 'test-repo', '.git', 'config')), 'the test\'s repository is its own');
    assert.doesNotMatch(readFileSync(path.join(dir, 'decoy', '.git', 'config'), 'utf8'), /worktree/, 'the decoy got no core.worktree');
    // With the variables, the same `git init` writes core.worktree into the decoy: the failure the scrub prevents.
    git(['init', '-q', path.join(dir, 'test-repo-2')], { env: pointed });
    assert.match(readFileSync(path.join(dir, 'decoy', '.git', 'config'), 'utf8'), /worktree/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the copy\'s own repository reads this repository\'s objects and has HEAD, main and origin/main', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pre-push-repo-'));
  try {
    const head = git(['rev-parse', 'HEAD'], { cwd: ROOT }).stdout.trim();
    scratchRepository(dir, { head, base: head, branch: 'batch/test', url: 'https://example.invalid/r.git' });
    const env = gitFree();
    assert.equal(git(['rev-parse', 'HEAD', 'origin/main', 'main'], { cwd: dir, env }).stdout.trim().split('\n').join(' '), `${head} ${head} ${head}`);
    assert.equal(git(['cat-file', '-t', head], { cwd: dir, env }).stdout.trim(), 'commit', 'the objects come through alternates');
    assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, env }).stdout.trim(), 'batch/test');
    assert.equal(git(['rev-parse', '--show-toplevel'], { cwd: dir, env }).stdout.trim().toLowerCase(), dir.replaceAll('\\', '/').toLowerCase(), 'Git in the copy finds the copy\'s repository');
    assert.match(readFileSync(path.join(dir, '.git', 'config'), 'utf8'), /pushurl = agent-push-blocked-by-owner-policy:\/\//);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const sarif = (results, severity = '8.1') => ({
  runs: [{ tool: { driver: { rules: [{ id: 'js/incomplete-sanitization', properties: { 'security-severity': severity } }, { id: 'js/http-to-file-access', properties: { 'security-severity': '6.1' } }] } }, results }],
});
const at = (ruleId, uri, line = 1) => ({ ruleId, message: { text: 'm' }, locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: line } } }] });

test('CodeQL: a new high result fails; a result already alerted on main, or medium, is a note', () => {
  const changed = new Set(['scripts/quality/harden-runner-drops.test.mjs']);
  // PR #35 alert 18: js/incomplete-sanitization, security severity 8.1, at harden-runner-drops.test.mjs:262.
  const alert18 = codeqlFindings([sarif([at('js/incomplete-sanitization', 'scripts/quality/harden-runner-drops.test.mjs', 262)])], new Set(), changed);
  assert.equal(alert18.failing.length, 1);
  assert.match(alert18.failing[0], /harden-runner-drops\.test\.mjs:262/);
  const known = codeqlFindings([sarif([at('js/incomplete-sanitization', 'a.mjs')])], new Set(['js/incomplete-sanitization\ta.mjs']), changed);
  assert.deepEqual([known.failing.length, known.notes.length], [0, 1]);
  // A file the branch changes may hold a new result of a rule main already has there: GitHub compares alerts, not a rule and a path (review of 2026-12-14, F3).
  const knownButChanged = codeqlFindings([sarif([at('js/incomplete-sanitization', 'scripts/quality/harden-runner-drops.test.mjs', 300)])], new Set(['js/incomplete-sanitization\tscripts/quality/harden-runner-drops.test.mjs']), changed);
  assert.equal(knownButChanged.failing.length, 1, 'a high result in a changed file fails even when main has an alert of its rule there');
  const medium = codeqlFindings([sarif([at('js/http-to-file-access', 'scripts/quality/harden-runner-drops.test.mjs')])], new Set(), changed);
  assert.deepEqual([medium.failing.length, medium.notes.length], [0, 1]);
  assert.match(medium.notes[0], /in a changed file/);
  assert.equal(codeqlFindings([sarif([at('js/incomplete-sanitization', 'b.mjs')], String(CODEQL_FAIL_AT))], new Set(), changed).failing.length, 1, 'exactly 7.0 is high');
  assert.equal(codeqlFindings([sarif([at('js/incomplete-sanitization', 'b.mjs')], '6.9')], new Set(), changed).failing.length, 0);
});

test('CodeQL: no SARIF run fails, never passes', () => {
  for (const input of [[], [{}], [{ runs: [] }]]) {
    assert.deepEqual(codeqlFindings(input, new Set(), new Set()).failing, ['the analysis wrote no SARIF run, so nothing was checked']);
  }
  assert.deepEqual(codeqlFindings([sarif([])], new Set(), new Set()), { failing: [], notes: [] });
});
