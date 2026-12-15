// Tests of scripts/quality/pre-push.mjs (owner, 2026-12-13: every CI failure a local run can reproduce is checked by it
// before a push). Every step of ci.yml is classified, each local step runs CI's command and pins CI's tool versions, and
// the CodeQL reader fails a new high result and an empty analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CODEQL_FAIL_AT, GITLEAKS, LOCAL, ROOT, codeqlFindings, gitFree, plan, readWorkflow, scratchRepository, stepKey } from './pre-push.mjs';
// The names of Task 1207 Revision 1, read from the namespace so that each test fails on its own before they exist.
import * as prePush from './pre-push.mjs';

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

// Task 1207 Review 2 F1 (Revision 1 R1): CodeQL js/command-line-injection at the `.cmd` branch of `run`, and
// js/insecure-temporary-file at the fixed names in the system temporary folder.
test('R1: no child process gets a shell; npm and npx run as Node with the CLI script of the npm that ships with it', () => {
  const source = readFileSync(path.join(ROOT, 'scripts', 'quality', 'pre-push.mjs'), 'utf8');
  // The option as a key (`shell: x`) or a shorthand property (`{ ..., shell }`); the word in a comment is no option.
  assert.doesNotMatch(source, /\bshell\s*:|[{,]\s*shell\s*[,}]/, 'no spawn option `shell`');
  for (const [make, cli] of [[prePush.npm, 'npm-cli.js'], [prePush.npx, 'npx-cli.js']]) {
    assert.equal(typeof make, 'function');
    const [file, args] = make('ci', '--dry-run');
    assert.equal(file, process.execPath, 'the running Node, never npm.cmd');
    assert.equal(path.basename(args[0]), cli);
    assert.ok(existsSync(args[0]), `${args[0]} exists`);
    assert.deepEqual(args.slice(1), ['ci', '--dry-run']);
  }
});

test('R1: two runs get two different work folders, each made new and empty in the system temporary folder', () => {
  assert.equal(typeof prePush.workFolder, 'function');
  const a = prePush.workFolder();
  const b = prePush.workFolder();
  try {
    assert.notEqual(a, b);
    for (const d of [a, b]) {
      assert.equal(path.dirname(d), tmpdir());
      assert.match(path.basename(d), /^lero-al-pre-push-[A-Za-z0-9]{6}$/);
      assert.deepEqual(readdirSync(d), []);
    }
  } finally {
    for (const d of [a, b]) rmSync(d, { recursive: true, force: true });
  }
});

test('R1: the result file of a full run is written under the per-user cache folder, never the system temporary folder', () => {
  assert.equal(typeof prePush.cacheRoot, 'function');
  const head = 'a'.repeat(40);
  assert.equal(prePush.RESULT_DIR, path.join(prePush.cacheRoot(), 'pre-push'));
  assert.equal(prePush.resultFile(head), path.join(prePush.cacheRoot(), 'pre-push', `${head}.json`));
  assert.ok(!prePush.resultFile(head).toLowerCase().startsWith(tmpdir().toLowerCase()), 'not under os.tmpdir()');
});

// The CodeQL run of Revision 1 on the revised tree: js/command-line-injection at `run`'s spawnSync, the source the
// zizmor lock fetched from the network, whose version named the folder of the program that runs.
test('R1: the folder of zizmor is named by the action\'s pinned commit in ci.yml, never by text of a download', () => {
  assert.equal(typeof prePush.zizmorFolder, 'function');
  const ref = wf.jobs.workflows.steps.find((s) => String(s.uses ?? '').startsWith('zizmorcore/zizmor-action@')).uses.split('@')[1];
  assert.equal(prePush.zizmorFolder(ref), path.join(prePush.cacheRoot(), `zizmor-action-${ref}`));
  for (const bad of ['v0.7.1', '85b2b9fb', `../${'a'.repeat(40)}`, `${'a'.repeat(40)}/..`, '']) assert.throws(() => prePush.zizmorFolder(bad), /full commit SHA/, bad);
});

// Task 1207 Review 2 F2 (Revision 1 R2): checklists I7 and V7 run CodeQL on the working tree.
test('R2: --worktree is taken only with --only; the copy holds the working tree, not HEAD', () => {
  assert.equal(typeof prePush.parseArgs, 'function');
  assert.deepEqual(prePush.parseArgs(['--only', 'codeql', '--worktree']), { only: new Set(['codeql']), worktree: true });
  assert.deepEqual(prePush.parseArgs(['--worktree', '--only', 'codeql']), { only: new Set(['codeql']), worktree: true });
  assert.deepEqual(prePush.parseArgs([]), { only: null, worktree: false });
  assert.match(prePush.parseArgs(['--worktree']).error, /--worktree.*--only/);
  assert.match(prePush.parseArgs(['--only']).error, /--only/);
  const dir = mkdtempSync(path.join(tmpdir(), 'pre-push-worktree-'));
  try {
    const repo = path.join(dir, 'repo');
    const copy = path.join(dir, 'copy');
    const env = gitFree();
    assert.equal(git(['init', '-q', repo], { env }).status, 0);
    const put = (rel, body) => { mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); writeFileSync(path.join(repo, rel), body); };
    put('.gitignore', 'ignored.txt\n');
    put('a/tracked.mjs', 'old\n');
    put('gone.mjs', 'x\n');
    assert.equal(git(['add', '.gitignore', 'a/tracked.mjs', 'gone.mjs'], { cwd: repo, env }).status, 0);
    put('a/tracked.mjs', 'changed in the working tree\n');
    put('new.mjs', 'untracked\n');
    put('ignored.txt', 'ignored\n');
    rmSync(path.join(repo, 'gone.mjs'));
    mkdirSync(copy);
    prePush.copyWorktree(repo, copy);
    assert.equal(readFileSync(path.join(copy, 'a', 'tracked.mjs'), 'utf8'), 'changed in the working tree\n');
    assert.equal(readFileSync(path.join(copy, 'new.mjs'), 'utf8'), 'untracked\n');
    assert.ok(!existsSync(path.join(copy, 'ignored.txt')), 'an ignored file stays out');
    assert.ok(!existsSync(path.join(copy, 'gone.mjs')), 'a file deleted in the working tree stays out');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Task 1207 Review 7 F12 (Revision 6 R5): the public .git/info/exclude hides the internal folders from
// `git ls-files --exclude-standard`, so the CodeQL run of I7 and V7 scanned none of the hook files.
test('R5: --worktree also copies the internal JavaScript and TypeScript files .gitignore does not ignore', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pre-push-internal-'));
  try {
    const repo = path.join(dir, 'repo');
    const copy = path.join(dir, 'copy');
    const env = gitFree();
    assert.equal(git(['init', '-q', repo], { env }).status, 0);
    const put = (rel, body) => { mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); writeFileSync(path.join(repo, rel), body); };
    // The public repository's own way of hiding the internal folders.
    writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.claude/\ndocs/\ntasks/\n');
    put('.gitignore', '.claude/ignored.mjs\n');
    put('src/public.ts', 'public\n');
    put('.claude/tools/x.mjs', 'hook\n');
    put('.claude/ignored.mjs', 'ignored by .gitignore\n');
    put('.claude/notes.md', 'not code\n');
    put('docs/y.ts', 'internal ts\n');
    mkdirSync(copy);
    const internal = prePush.copyWorktree(repo, copy);
    assert.deepEqual([...internal].sort(), ['.claude/tools/x.mjs', 'docs/y.ts'], 'the internal code files that were copied');
    assert.equal(readFileSync(path.join(copy, '.claude', 'tools', 'x.mjs'), 'utf8'), 'hook\n');
    assert.equal(readFileSync(path.join(copy, 'docs', 'y.ts'), 'utf8'), 'internal ts\n');
    assert.equal(readFileSync(path.join(copy, 'src', 'public.ts'), 'utf8'), 'public\n');
    assert.ok(!existsSync(path.join(copy, '.claude', 'ignored.mjs')), 'a file .gitignore ignores stays out');
    assert.ok(!existsSync(path.join(copy, '.claude', 'notes.md')), 'an internal file that is not JavaScript or TypeScript stays out');
    // Empty input: no internal file, nothing copied.
    const bare = path.join(dir, 'bare');
    const bareCopy = path.join(dir, 'bare-copy');
    assert.equal(git(['init', '-q', bare], { env }).status, 0);
    writeFileSync(path.join(bare, 'a.mjs'), 'a\n');
    mkdirSync(bareCopy);
    assert.deepEqual([...prePush.copyWorktree(bare, bareCopy)], []);
    // A high result in an internal file fails the run: it is in the changed names, never a note of main.
    const names = prePush.changedSet('src/public.ts\n\n', internal);
    assert.deepEqual([...names].sort(), ['.claude/tools/x.mjs', 'docs/y.ts', 'src/public.ts']);
    assert.deepEqual([...prePush.changedSet('', [])], [], 'empty input');
    assert.equal(codeqlFindings([sarif([at('js/incomplete-sanitization', '.claude/tools/x.mjs', 3)])], new Set(['js/incomplete-sanitization\t.claude/tools/x.mjs']), names).failing.length, 1, 'a result in an internal file is not a note of main');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Task 1207 Review 7 F13 (Revision 6 R6): `--help` started the 1.5-hour run. Only parseArgs is called here: a call of the
// script itself with an unknown argument would start that run on the unchanged code.
test('R6: parseArgs refuses every argument other than --only <jobs> and --worktree, with the usage', () => {
  for (const bad of [['--help'], ['-h'], ['--work-tree'], ['stray'], ['--only', 'codeql', 'stray'], ['--only', 'codeql', '--worktree', '--help'], ['--only=codeql', '--bogus'], ['--worktree', '--only', 'codeql', '--work-tree']]) {
    const got = prePush.parseArgs(bad);
    assert.match(String(got.error), /usage: node scripts\/quality\/pre-push\.mjs/, bad.join(' '));
    assert.equal(got.only, undefined, `${bad.join(' ')}: no job set is returned with an error`);
  }
  assert.deepEqual(prePush.parseArgs(['--only=codeql', '--worktree']), { only: new Set(['codeql']), worktree: true });
  assert.deepEqual(prePush.parseArgs(['--only', 'codeql,quality']), { only: new Set(['codeql', 'quality']), worktree: false });
  assert.deepEqual(prePush.parseArgs([]), { only: null, worktree: false });
  assert.match(prePush.parseArgs(['--only']).error, /--only/);
  assert.match(prePush.parseArgs(['--only', '--worktree']).error, /--only/);
});

test('CodeQL: no SARIF run fails, never passes', () => {
  for (const input of [[], [{}], [{ runs: [] }]]) {
    assert.deepEqual(codeqlFindings(input, new Set(), new Set()).failing, ['the analysis wrote no SARIF run, so nothing was checked']);
  }
  assert.deepEqual(codeqlFindings([sarif([])], new Set(), new Set()), { failing: [], notes: [] });
});
