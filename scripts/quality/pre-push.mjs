#!/usr/bin/env node
// node scripts/quality/pre-push.mjs [--only <job>[,<job>...] [--worktree]]
// --worktree (with --only): the copy holds the files of the working tree instead of HEAD, and no result file is written,
// so checklists I7 and V7 run `--only codeql --worktree` on an uncommitted tree and H1b still needs the full run on HEAD
// (Task 1207 Review 2 F2: CodeQL ran only at H1b, after the approval).
// Local CI before a push (owner, 2026-12-13, translated: "collect all the CI findings on GitHub and add them to the
// gates scripts, so that such problems do not repeat"; "no new task, you can add all of it to the gates yourself").
// The 17 red CI runs from 2026-12-03 to 2026-12-13 failed at steps no local checklist ran before the push:
// changed-line coverage (48990822937, 48403973798), the suite in CI's environment (48984019110: GITHUB_ACTIONS set;
// 48077108333: a test read an internal file the public tree lacks), the product checks and the change report
// (47096741067), the dependency audit (47491834755), gitleaks (48403973798), the homepage grid (47192876201) and CodeQL
// (PR #35 alert 18; batch/1181, 48403973798). This runs every step of .github/workflows/ci.yml that a local run
// reproduces, with CI's command, on the tree of HEAD alone (`git archive HEAD`: no internal and no untracked file), in
// CI's environment (CI, GITHUB_ACTIONS and the workflow's env), against CI's base: GitHub's main, an ancestor of HEAD,
// so the pull request's merge commit has HEAD's tree. Every step of ci.yml is in STEPS as local, setup or runner;
// pre-push.test.mjs fails on a step that is in none. Exit 0: every local step passed; 1: a step failed; 2: a precondition.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseArgs as parseNodeArgs } from 'node:util';
import yaml from 'js-yaml';
import { INTERNAL_PATHS } from '../lib/internal-paths.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const isWin = process.platform === 'win32';

// Tools CI downloads, pinned here to the same release and checked against the publisher's sha256.
// gitleaks: ci.yml GITLEAKS_VERSION; the sha256 of the Windows archive is the release's gitleaks_<v>_checksums.txt line
// (its linux_x64 line equals ci.yml's GITLEAKS_SHA256, so the file is the one CI's pin was taken from).
export const GITLEAKS = {
  version: '8.24.3',
  win32: { asset: 'gitleaks_8.24.3_windows_x64.zip', sha256: '3f1a35578631dbfe633cc5b49e6c906e55ff14a4bfd7336a10fb27fe33b6dcd2', bin: 'gitleaks.exe' },
  linux: { asset: 'gitleaks_8.24.3_linux_x64.tar.gz', sha256: '9991e0b2903da4c8f6122b5c3186448b927a5da4deef1fe45271c3793f4ee29c', bin: 'gitleaks' },
};
// CodeQL: the CLI of run 49086049885's CodeQL job (`/opt/hostedtoolcache/CodeQL/2.27.6`), from the codeql-action
// release `codeql-bundle-v2.27.6`; sha256 is the asset digest GitHub publishes for it. The license allows it: CodeQL
// may analyse an open source codebase, and LICENSE is MIT (OSI-approved).
export const CODEQL = {
  version: '2.27.6',
  win32: { asset: 'codeql-bundle-win64.tar.gz', sha256: '4e66fa176fd169c018aad7b2197cc2c24daf498f7558be62e9bde3d7fb2b495b', bin: 'codeql.exe' },
};
// Security severity of a CodeQL rule: 9.0 and above critical, 7.0-8.9 high (GitHub, "About alert severity and security
// severity levels"); PR #35 and batch/1181 failed CodeQL on "1 new alert including 1 high severity".
export const CODEQL_FAIL_AT = 7.0;
// The per-user cache folder of the gates (the pinned tools, the results): not the system temporary folder, whose files
// are "by default accessible to other users" (CodeQL js/insecure-temporary-file; Task 1207 Review 2 F1).
export function cacheRoot() {
  const base = isWin ? (process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local')) : path.join(homedir(), '.cache');
  return path.join(base, 'lero-al-gates');
}
// Where a full run leaves its result, `<HEAD>.json` (read by .claude/tools/checklist-gate.mjs before a push block).
export const RESULT_DIR = path.join(cacheRoot(), 'pre-push');
export const resultFile = (head) => path.join(RESULT_DIR, `${head}.json`);
// The work folder of one run: a new folder with six random characters (fs.mkdtempSync, "Creates a unique temporary
// directory"), never a fixed name another user could create first; removed when the run ends.
export const workFolder = () => mkdtempSync(path.join(tmpdir(), 'lero-al-pre-push-'));

// Every step of ci.yml by `<job> :: <label>` (label: the step's name, else its first `run` line, else its action
// without the ref). local: run here; setup: what the copy, the local Node and the local browser already give; runner: only
// GitHub's runner can run it, with the reason and what holds it.
const RUNNER = {
  egress: 'the Harden-Runner agent exists only on the runner; harden-runner-drops.mjs reads its log after the run (H5)',
  secrets: 'the job takes the `security-ci` environment secrets and the real Supabase development project; models never read them (A13); held by the job on GitHub after the owner approves the deployment',
  aggregate: 'it reads the other jobs\' results on GitHub',
};
const SETUP = {
  checkout: 'the copy of HEAD (`git archive HEAD`)',
  node: 'the local Node is checked equal to ci.yml\'s setup-node `node-version`',
  modules: 'the copy\'s own `npm ci`, run once before the first step that needs it',
  browser: 'the local Playwright Chromium (product checks, homepage grid and locale leak run with it)',
  artifact: 'the steps run in one copy, so a later job reads the earlier job\'s files in place',
  cache: 'a cache of the runner',
};
export function stepKey(job, step) {
  const label = step.name ?? (step.run ? String(step.run).split('\n')[0].trim() : String(step.uses ?? '').replace(/@.*$/, ''));
  return `${job} :: ${label}`;
}
export function kindOf(job, step) {
  const key = stepKey(job, step);
  const uses = String(step.uses ?? '').replace(/@.*$/, '');
  if (job === 'authz' || job === 'click-shield') return { kind: 'runner', why: RUNNER.secrets };
  if (job === 'required') return { kind: 'runner', why: RUNNER.aggregate };
  if (uses === 'step-security/harden-runner' || step.name === 'Egress block in force' || step.name === 'No refused connection') return { kind: 'runner', why: RUNNER.egress };
  if (uses === 'actions/checkout') return { kind: 'setup', why: SETUP.checkout };
  if (uses === 'actions/setup-node') return { kind: 'setup', why: SETUP.node };
  if (uses === 'actions/upload-artifact' || uses === 'actions/download-artifact') return { kind: 'setup', why: SETUP.artifact };
  if (/^actions\/cache\//.test(uses) || /^Browser cache key|^Cached system packages|^Downloaded system packages|^Browser and its system packages restored|^Browser cache saved/.test(step.name ?? '')) return { kind: 'setup', why: SETUP.cache };
  if (/^Browser /.test(step.name ?? '')) return { kind: 'setup', why: SETUP.browser };
  if (!step.name && (step.run === 'npm ci' || step.run === 'npm ci --ignore-scripts')) return { kind: 'setup', why: SETUP.modules };
  return LOCAL[key] ? { kind: 'local', ...LOCAL[key] } : { kind: 'unclassified', key };
}

// The local steps. `ci` is the text of the ci.yml `run` the command reproduces (pre-push.test.mjs holds it against ci.yml).
const node = (...args) => [process.execPath, args];
// npm and npx run as the running Node with the CLI script of the npm that ships with it (npm's package.json "bin":
// bin/npm-cli.js, bin/npx-cli.js; beside node.exe on Windows, under lib/ elsewhere), never through npm.cmd: a `.cmd`
// file runs only through a command shell, and the `shell` option is "not recommended, see DEP0190"
// (nodejs.org/api/child_process.html; CodeQL js/command-line-injection, Task 1207 Review 2 F1).
const NPM_BIN = isWin ? path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin') : path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin');
export const npm = (...args) => [process.execPath, [path.join(NPM_BIN, 'npm-cli.js'), ...args]];
export const npx = (...args) => [process.execPath, [path.join(NPM_BIN, 'npx-cli.js'), ...args]];
export const LOCAL = {
  'quality :: OWASP reference — upstream equals the committed registry': { ci: 'node scripts/quality/owasp.mjs sync --verify', cmd: () => node('scripts/quality/owasp.mjs', 'sync', '--verify') },
  'quality :: ESLint (includes the OWASP JS/TS security rules)': { ci: 'npm run lint', cmd: () => npm('run', 'lint') },
  'quality :: TypeScript': { ci: 'npm run typecheck', cmd: () => npm('run', 'typecheck') },
  'quality :: Quality script tests (every scripts/quality/*.test.mjs, so a new one cannot be left out)': { ci: 'node --test "scripts/quality/*.test.mjs"', cmd: () => node('--test', 'scripts/quality/*.test.mjs') },
  'quality :: Every file in the repository (encoding, invisible characters, secrets, syntax of every file type, links, kickoffs)': { ci: 'node scripts/quality/check-files.mjs --all', cmd: () => node('scripts/quality/check-files.mjs', '--all') },
  'quality :: Product checks (i18n, design system, UI contract, grants)': { ci: 'node scripts/quality/product-gates.mjs', cmd: () => node('scripts/quality/product-gates.mjs') },
  'unit :: Build (compiled CSS used by regression tests)': { ci: 'npm run build', cmd: () => npm('run', 'build') },
  'unit :: Tests with coverage, no focused tests, no retries': { ci: 'npm test -- --coverage --allowOnly=false --passWithNoTests=false --retry=0', cmd: () => npm('test', '--', '--coverage', '--allowOnly=false', '--passWithNoTests=false', '--retry=0') },
  'unit :: Every changed product line runs in a test (quality-gates.md §8)': { ci: 'node scripts/quality/changed-lines-coverage.mjs --base "$base"', cmd: (c) => node('scripts/quality/changed-lines-coverage.mjs', '--base', c.base) },
  'dependencies :: Lockfile is enforced': { ci: 'npm ci --ignore-scripts', run: lockfileInSync },
  'dependencies :: Production dependencies have no high or critical advisory': { ci: 'node scripts/quality/audit-gate.mjs --omit-dev --level high', cmd: () => node('scripts/quality/audit-gate.mjs', '--omit-dev', '--level', 'high') },
  'dependencies :: Every dependency has no high or critical advisory': { ci: 'node scripts/quality/audit-gate.mjs --level high', cmd: () => node('scripts/quality/audit-gate.mjs', '--level', 'high') },
  'change-report :: Report; a missing or brand-new package or a foreign lockfile source fails': { ci: 'node scripts/quality/change-report.mjs "$base" HEAD', cmd: (c) => node('scripts/quality/change-report.mjs', c.base, 'HEAD') },
  'sbom :: Generate and validate the SBOM': { ci: 'npx --yes @cyclonedx/cyclonedx-npm@6.0.1 --omit dev --validate --output-format JSON --output-file sbom.cdx.json', cmd: () => npx('--yes', '@cyclonedx/cyclonedx-npm@6.0.1', '--omit', 'dev', '--validate', '--output-format', 'JSON', '--output-file', 'sbom.cdx.json') },
  'codeql :: github/codeql-action/init': { ci: 'github/codeql-action/init', run: codeqlInit },
  'codeql :: github/codeql-action/analyze': { ci: 'github/codeql-action/analyze', run: codeqlAnalyze },
  'secrets :: Every commit of the change is scanned for secrets (gitleaks, version and sha256 pinned)': { ci: '"${RUNNER_TEMP}/gitleaks" git --redact --verbose --no-banner --exit-code=2 --log-opts="${range}" .', run: gitleaks },
  'workflows :: zizmorcore/zizmor-action': { ci: 'zizmorcore/zizmor-action', run: zizmor },
  'storybook-build :: npm run build-storybook': { ci: 'npm run build-storybook', cmd: () => npm('run', 'build-storybook') },
  'homepage-grid :: npm run check:card-track-monotonicity': { ci: 'npm run check:card-track-monotonicity', cmd: () => npm('run', 'check:card-track-monotonicity') },
  'homepage-grid :: npm run check:homepage-grid': { ci: 'npm run check:homepage-grid', cmd: () => npm('run', 'check:homepage-grid') },
  "locale-leak :: Every Story renders in every locale; leaks reported under the owner's migration exception": { ci: 'node scripts/check-locale-leak.mjs --mantine-only --report-only-leaks "--shard=${SHARD}/6"', run: localeLeak },
};

export function readWorkflow(file = path.join(ROOT, '.github', 'workflows', 'ci.yml')) {
  const wf = yaml.load(readFileSync(file, 'utf8'));
  if (!wf || typeof wf !== 'object' || !wf.jobs || !Object.keys(wf.jobs).length) throw new Error(`${file}: no jobs`);
  return wf;
}
export function plan(wf) {
  const steps = [];
  for (const [job, def] of Object.entries(wf.jobs)) {
    if (!Array.isArray(def.steps) || !def.steps.length) throw new Error(`job ${job}: no steps`);
    for (const step of def.steps) steps.push({ job, step, key: stepKey(job, step), ...kindOf(job, step) });
  }
  return steps;
}

function run(file, args, opts = {}) {
  const r = spawnSync(file, args, { stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, ...opts });
  if (r.error) throw r.error;
  return r;
}
function git(args, cwd = ROOT) {
  const r = run('git', args, { cwd, capture: true, env: gitFree() });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}
function cacheDir(name) {
  const dir = path.join(cacheRoot(), name);
  mkdirSync(dir, { recursive: true });
  return dir;
}
async function sha256(file) {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}
// A pinned release asset: downloaded once into the cache, its sha256 checked on every run before it is used.
async function pinnedAsset(url, file, want) {
  if (!existsSync(file) || (await sha256(file)) !== want) {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  }
  const got = await sha256(file);
  if (got !== want) { rmSync(file, { force: true }); throw new Error(`${path.basename(file)}: sha256 ${got}, pinned ${want}`); }
}
// The environment without any variable that points Git at another repository or work tree.
export function gitFree(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)$/i.test(k)));
}
// The copy's own repository, built from files: the branch of HEAD at HEAD's commit, main and origin/main at the base,
// the objects read from this repository through objects/info/alternates (Git never writes or prunes an alternate), and a
// copy of this repository's index (it equals HEAD: no staged change). Git in the copy, and every test that runs Git
// there, writes only into this throwaway repository. A run that set GIT_DIR and GIT_WORK_TREE instead let the `git init`
// of owasp.test.mjs and check-files.test.mjs write core.worktree into this repository's .git/config (2026-12-13).
export function scratchRepository(copy, { head, base, branch, url }) {
  const g = path.join(copy, '.git');
  const ref = (name, sha) => { const f = path.join(g, ...name.split('/')); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, `${sha}\n`); };
  mkdirSync(path.join(g, 'objects', 'info'), { recursive: true });
  mkdirSync(path.join(g, 'refs', 'tags'), { recursive: true });
  writeFileSync(path.join(g, 'HEAD'), branch === 'HEAD' ? `${head}\n` : `ref: refs/heads/${branch}\n`);
  if (branch !== 'HEAD') ref(`refs/heads/${branch}`, head);
  if (branch !== 'main') ref('refs/heads/main', base);
  ref('refs/remotes/origin/main', base);
  writeFileSync(path.join(g, 'objects', 'info', 'alternates'), `${path.join(ROOT, '.git', 'objects').replaceAll('\\', '/')}\n`);
  writeFileSync(path.join(g, 'config'), ['[core]', '\trepositoryformatversion = 0', '\tfilemode = false', '\tbare = false', '\tsymlinks = false', '\tignorecase = true', '\tautocrlf = false', '\tquotePath = false', '[remote "origin"]', `\turl = ${url}`, '\tpushurl = agent-push-blocked-by-owner-policy://', '\tfetch = +refs/heads/*:refs/remotes/origin/*', ''].join('\n'));
  writeFileSync(path.join(g, 'index'), readFileSync(path.join(ROOT, '.git', 'index')));
}
// What a run must leave as it found it: this repository's config, HEAD and branch references.
function repositoryState() {
  const g = path.join(ROOT, '.git');
  const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  return { config: read(path.join(g, 'config')), HEAD: read(path.join(g, 'HEAD')), refs: git(['for-each-ref', '--format=%(refname) %(objectname)']), 'packed-refs': read(path.join(g, 'packed-refs')) };
}
// --worktree: the files of the working tree, tracked or untracked and not ignored (`git ls-files --cached --others
// --exclude-standard`), copied into `copy`; a file deleted in the working tree, a link and a submodule are left out.
// The public repository's .git/info/exclude hides the internal folders (`scripts/lib/internal-paths.mjs`) from
// `--exclude-standard`, so the CodeQL run of I7 and V7 scanned none of the hook files (Task 1207 Review 7 F12): the
// internal JavaScript and TypeScript files that .gitignore does not ignore are copied too, listed by
// `git ls-files --cached --others --exclude-per-directory=.gitignore -- <internal paths>`, the form of
// `internalFiles` in `scripts/lib/internal-paths.mjs` (https://git-scm.com/docs/git-ls-files: `--exclude-per-directory`
// reads .gitignore only; `--exclude-standard` would add .git/info/exclude), with Git's environment cleaned (`gitFree`).
// Returns the internal files copied.
const INTERNAL_CODE = /\.[cm]?[jt]sx?$/;
export function copyWorktree(root, copy) {
  const list = (args) => {
    const r = run('git', ['ls-files', '-z', '--cached', '--others', ...args], { cwd: root, capture: true, env: gitFree() });
    if (r.status !== 0) throw new Error(`git ls-files: ${r.stderr.trim()}`);
    return r.stdout.split('\0').filter(Boolean);
  };
  const internal = new Set(list(['--exclude-per-directory=.gitignore', '--', ...INTERNAL_PATHS]).filter((rel) => INTERNAL_CODE.test(rel)));
  const copied = [];
  for (const rel of new Set([...list(['--exclude-standard']), ...internal])) {
    if (path.isAbsolute(rel) || rel.split('/').includes('..')) throw new Error(`git ls-files: ${rel} lies outside the repository`);
    const from = path.join(root, rel);
    if (!existsSync(from) || !lstatSync(from).isFile()) continue;
    const to = path.join(copy, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    if (internal.has(rel)) copied.push(rel);
  }
  return copied;
}
// The arguments: --only <job>[,<job>...] and --worktree, which needs --only (H1b's full run is on HEAD). Any other
// argument is refused before any work (Task 1207 Review 7 F13: `--help` started the 1.5-hour run): Node's `util.parseArgs`
// is strict by default and throws on an unknown option or a positional word
// (https://nodejs.org/api/util.html#utilparseargsconfig).
const USAGE = 'usage: node scripts/quality/pre-push.mjs [--only <job>[,<job>...] [--worktree]]';
export function parseArgs(argv) {
  let values;
  try {
    ({ values } = parseNodeArgs({ args: argv, options: { only: { type: 'string' }, worktree: { type: 'boolean' } }, strict: true, allowPositionals: false }));
  } catch (e) {
    return { error: `${e?.message ?? e}\n${USAGE}` };
  }
  const jobs = values.only === undefined ? null : values.only.split(',').filter(Boolean);
  if (jobs && !jobs.length) return { error: `--only needs a job name: --only codeql\n${USAGE}` };
  const worktree = values.worktree === true;
  if (worktree && !jobs) return { error: `--worktree runs only with --only <job>: H1b needs the full run on HEAD\n${USAGE}` };
  return { only: jobs ? new Set(jobs) : null, worktree };
}
const TAR = isWin ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

async function lockfileInSync(ctx) {
  const dir = path.join(ctx.work, 'lockfile');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const f of ['package.json', 'package-lock.json', '.npmrc']) if (existsSync(path.join(ctx.copy, f))) writeFileSync(path.join(dir, f), readFileSync(path.join(ctx.copy, f)));
  // `npm ci` refuses a package.json and lockfile that are out of sync before it installs; --dry-run installs nothing.
  return run(...npm('ci', '--ignore-scripts', '--dry-run'), { cwd: dir, env: ctx.env }).status;
}

async function gitleaks(ctx) {
  if (existsSync(path.join(ctx.copy, '.gitleaks.toml'))) { console.error('a .gitleaks.toml would replace the scanner\'s rules; remove it (Task 970)'); return 1; }
  const pin = isWin ? GITLEAKS.win32 : GITLEAKS.linux;
  const dir = cacheDir(`gitleaks-${GITLEAKS.version}`);
  const archive = path.join(dir, pin.asset);
  await pinnedAsset(`https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS.version}/${pin.asset}`, archive, pin.sha256);
  const bin = path.join(dir, pin.bin);
  if (run(TAR, ['-xf', archive, '-C', dir, pin.bin]).status !== 0) return 1;
  console.log(`gitleaks ${GITLEAKS.version}, range: --no-merges ${ctx.base}..HEAD`);
  // In the repository itself: gitleaks reads the commits, and .gitleaksignore of HEAD is the tracked one.
  return run(bin, ['git', '--redact', '--verbose', '--no-banner', '--exit-code=2', `--log-opts=--no-merges ${ctx.base}..HEAD`, '.'], { cwd: ROOT, env: ctx.env }).status;
}

// The folder of zizmor, named by the action's commit that ci.yml pins (a full SHA, checked), never by text of the
// download: a path built from a network response chose the program that runs (CodeQL js/command-line-injection, the
// CodeQL run of Task 1207 Revision 1).
export function zizmorFolder(ref) {
  if (!/^[0-9a-f]{40}$/.test(ref)) throw new Error(`zizmor-action is not pinned to a full commit SHA in ci.yml: ${ref}`);
  return path.join(cacheRoot(), `zizmor-action-${ref}`);
}
async function zizmor(ctx) {
  const ref = ctx.wf.jobs.workflows.steps.find((s) => String(s.uses ?? '').startsWith('zizmorcore/zizmor-action@')).uses.split('@')[1];
  const dir = zizmorFolder(ref);
  mkdirSync(dir, { recursive: true });
  // The action installs the zizmor its commit pins in support/locks/zizmor-<version>.txt, every wheel by sha256.
  const res = await fetch(`https://raw.githubusercontent.com/zizmorcore/zizmor-action/${ref}/support/locks/zizmor-latest.txt`);
  if (!res.ok) throw new Error(`zizmor lock of the action at ${ref}: HTTP ${res.status}`);
  const lock = await res.text();
  const version = /^zizmor==(\d+\.\d+\.\d+)/m.exec(lock)?.[1];
  if (!version) throw new Error('the action\'s lock names no zizmor version');
  const target = path.join(dir, 'site');
  const exe = path.join(target, 'bin', isWin ? 'zizmor.exe' : 'zizmor');
  if (!existsSync(exe)) {
    writeFileSync(path.join(dir, 'lock.txt'), lock);
    const py = isWin ? 'python' : 'python3';
    const r = run(py, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--no-input', '--only-binary=:all:', '--no-deps', '--require-hashes', '--target', target, '--requirement', path.join(dir, 'lock.txt')]);
    if (r.status !== 0 || !existsSync(exe)) throw new Error(`zizmor ${version}: pip install --require-hashes failed`);
  }
  // As the action with its defaults: persona regular, online audits when a token is in the environment.
  const args = ['--persona=regular', '--color=never'];
  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) { args.push('--no-online-audits'); console.log('zizmor: no GH_TOKEN in the environment, so the online audits run only in CI'); }
  console.log(`zizmor ${version} (zizmor-action ${ref.slice(0, 12)})`);
  return run(exe, [...args, '.'], { cwd: ctx.copy, env: ctx.env }).status;
}

async function localeLeak(ctx) {
  let worst = 0;
  for (let shard = 1; shard <= 6; shard += 1) {
    console.log(`locale leak shard ${shard}/6`);
    const s = run(process.execPath, ['scripts/check-locale-leak.mjs', '--mantine-only', '--report-only-leaks', `--shard=${shard}/6`], { cwd: ctx.copy, env: { ...ctx.env, SHARD: String(shard) } }).status;
    if (s !== 0) worst = s;
  }
  return worst;
}

async function codeqlCli() {
  if (!isWin) throw new Error('the local CodeQL pin is the Windows bundle; add the platform\'s asset and sha256 to CODEQL');
  const dir = cacheDir(`codeql-${CODEQL.version}`);
  const exe = path.join(dir, 'codeql', CODEQL.win32.bin);
  if (!existsSync(exe)) {
    const archive = path.join(dir, CODEQL.win32.asset);
    await pinnedAsset(`https://github.com/github/codeql-action/releases/download/codeql-bundle-v${CODEQL.version}/${CODEQL.win32.asset}`, archive, CODEQL.win32.sha256);
    if (run(TAR, ['-xzf', archive, '-C', dir]).status !== 0 || !existsSync(exe)) throw new Error('CodeQL bundle: extraction failed');
    rmSync(archive, { force: true });
  }
  return exe;
}
// CodeQL reads the copy before any build writes into it, as the CodeQL job reads a fresh checkout.
async function codeqlInit(ctx) {
  const exe = await codeqlCli();
  ctx.codeqlDb = path.join(ctx.work, 'codeql-db');
  rmSync(ctx.codeqlDb, { recursive: true, force: true });
  return run(exe, ['database', 'create', ctx.codeqlDb, '--db-cluster', '--language=javascript-typescript,actions', `--source-root=${ctx.copy}`, '--overwrite', '--threads=0'], { env: ctx.env }).status;
}
// The names CodeQL's result is compared with: the files Git lists as changed and, with --worktree, the internal code
// files of the copy, which the public repository's Git does not list (Task 1207 Review 7 F12).
export const changedSet = (names, internal = []) => new Set([...String(names).split('\n').filter(Boolean), ...internal]);
async function codeqlAnalyze(ctx) {
  const exe = await codeqlCli();
  if (!ctx.codeqlDb || !existsSync(ctx.codeqlDb)) { console.error('CodeQL: no database (the init step did not run)'); return 1; }
  const sarifs = [];
  for (const [lang, suite] of [['javascript', 'codeql/javascript-queries:codeql-suites/javascript-security-extended.qls'], ['actions', 'codeql/actions-queries:codeql-suites/actions-security-extended.qls']]) {
    const out = path.join(ctx.work, `codeql-${lang}.sarif`);
    // The repository's model pack under .github/codeql/extensions, which the action includes in the analysis.
    const extra = lang === 'javascript' ? [`--additional-packs=${path.join(ctx.copy, '.github', 'codeql', 'extensions')}`, '--model-packs=lero-al/javascript-models'] : [];
    const s = run(exe, ['database', 'analyze', path.join(ctx.codeqlDb, lang), suite, ...extra, '--format=sarif-latest', `--output=${out}`, '--threads=0'], { env: ctx.env }).status;
    if (s !== 0) return s;
    sarifs.push(JSON.parse(readFileSync(out, 'utf8')));
  }
  const known = mainAlerts();
  // --worktree: the files the working tree changes against the base, untracked ones included.
  const names = ctx.worktree ? [git(['diff', '--name-only', ctx.base]), git(['ls-files', '--others', '--exclude-standard'])].join('\n') : git(['diff', '--name-only', `${ctx.base}...HEAD`]);
  const changed = changedSet(names, ctx.internal);
  const { failing, notes } = codeqlFindings(sarifs, known, changed);
  for (const n of notes) console.log(`note: ${n}`);
  for (const f of failing) console.error(`CodeQL: ${f}`);
  console.log(`CodeQL ${CODEQL.version}: ${failing.length} new high or critical result(s), ${notes.length} note(s)`);
  return failing.length ? 1 : 0;
}
// The rule and path of every CodeQL alert on main, open or dismissed: a result already there is not new.
function mainAlerts() {
  const r = run('gh', ['api', '--paginate', 'repos/:owner/:repo/code-scanning/alerts?ref=refs/heads/main&tool_name=CodeQL&per_page=100', '--jq', '.[] | [.rule.id, .most_recent_instance.location.path] | @tsv'], { cwd: ROOT, capture: true });
  if (r.status !== 0) throw new Error(`gh api code-scanning/alerts: ${r.stderr.trim()}`);
  return new Set(r.stdout.split('\n').filter(Boolean));
}
export function codeqlFindings(sarifs, known, changed) {
  const failing = [];
  const notes = [];
  let runs = 0;
  for (const sarif of sarifs) {
    for (const r of sarif?.runs ?? []) {
      runs += 1;
      const rules = new Map();
      for (const rule of [...(r.tool?.driver?.rules ?? []), ...(r.tool?.extensions ?? []).flatMap((e) => e.rules ?? [])]) rules.set(rule.id, rule);
      for (const res of r.results ?? []) {
        const rule = rules.get(res.ruleId) ?? {};
        const sev = Number(rule.properties?.['security-severity'] ?? NaN);
        const loc = res.locations?.[0]?.physicalLocation;
        const file = loc?.artifactLocation?.uri ?? '?';
        const at = `${res.ruleId} ${file}:${loc?.region?.startLine ?? '?'} (security severity ${Number.isNaN(sev) ? 'none' : sev}): ${res.message?.text ?? ''}`;
        const high = Number.isNaN(sev) ? (res.level ?? rule.defaultConfiguration?.level) === 'error' : sev >= CODEQL_FAIL_AT;
        // A file the branch changes may hold a new result of a rule main already has there: GitHub compares alerts, not a rule and a path (review of 2026-12-14, F3).
        if (known.has(`${res.ruleId}\t${file}`) && !changed.has(file)) notes.push(`${at} — an alert of main already`);
        else if (high) failing.push(at);
        else notes.push(`${at}${changed.has(file) ? ' — in a changed file' : ''}`);
      }
    }
  }
  if (!runs) failing.push('the analysis wrote no SARIF run, so nothing was checked');
  return { failing, notes };
}

async function prepareAndRun(argv, holder) {
  const { only, worktree, error } = parseArgs(argv);
  if (error) { console.error(`pre-push: ${error}`); return 2; }
  const wf = readWorkflow();
  const steps = plan(wf);
  const unclassified = steps.filter((s) => s.kind === 'unclassified');
  if (unclassified.length) { for (const s of unclassified) console.error(`pre-push: ${s.key} is not classified in STEPS`); return 2; }

  // Preconditions: CI's Node, CI's base and a branch that contains it (the pull request's merge is then HEAD's tree).
  const ciNode = String(wf.jobs.quality.steps.find((s) => String(s.uses ?? '').startsWith('actions/setup-node@')).with['node-version']);
  if (process.versions.node !== ciNode) { console.error(`pre-push: Node ${process.versions.node}, CI runs ${ciNode}`); return 2; }
  const remoteMain = git(['ls-remote', 'origin', 'refs/heads/main']).split('\t')[0];
  const localMain = git(['rev-parse', 'origin/main']);
  if (!remoteMain || remoteMain !== localMain) { console.error(`pre-push: origin/main ${localMain.slice(0, 9)} is not GitHub's main ${remoteMain.slice(0, 9)}; the owner runs: git fetch origin`); return 2; }
  if (run('git', ['merge-base', '--is-ancestor', localMain, 'HEAD'], { cwd: ROOT }).status !== 0) { console.error('pre-push: HEAD does not contain main, so CI would test another tree; the branch takes main first'); return 2; }
  const head = git(['rev-parse', 'HEAD']);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (/^\s*worktree\s*=/m.test(readFileSync(path.join(ROOT, '.git', 'config'), 'utf8'))) { console.error('pre-push: .git/config sets core.worktree, so Git would read another folder as this repository; the owner removes it first'); return 2; }
  if (run('git', ['diff', '--cached', '--quiet'], { cwd: ROOT, env: gitFree() }).status !== 0) { console.error('pre-push: the index holds staged changes; the copy takes the index of HEAD, so commit or unstage them first'); return 2; }
  const before = repositoryState();

  const work = holder.work = workFolder();
  const copy = path.join(work, 'tree');
  mkdirSync(copy, { recursive: true });
  let internal = [];
  if (worktree) {
    internal = copyWorktree(ROOT, copy);
    console.log(`pre-push: ${internal.length} internal JavaScript/TypeScript file(s) are in the working-tree copy, so CodeQL reads them`);
  } else {
    const tarFile = path.join(work, 'head.tar');
    git(['archive', '--format=tar', `--output=${tarFile}`, 'HEAD']);
    if (run(TAR, ['-xf', tarFile, '-C', copy]).status !== 0) { console.error('pre-push: the tree of HEAD could not be extracted'); return 2; }
    rmSync(tarFile, { force: true });
  }
  scratchRepository(copy, { head, base: localMain, branch, url: git(['remote', 'get-url', 'origin']) });
  // CI's environment: the runner sets CI and GITHUB_ACTIONS and the workflow its env. No GIT_DIR or GIT_WORK_TREE: git in
  // the copy finds the copy's own repository, and a test's `git init` in its temporary folder stays there.
  const env = { ...gitFree(), ...Object.fromEntries(Object.entries(wf.env ?? {}).map(([k, v]) => [k, String(v)])), CI: 'true', GITHUB_ACTIONS: 'true', BASE_SHA: localMain, HEAD_SHA: head };
  const ctx = { wf, base: localMain, head, work, copy, env, worktree, internal };
  console.log(`pre-push: ${worktree ? 'the working tree on ' : ''}HEAD ${head.slice(0, 9)}, base ${localMain.slice(0, 9)} (GitHub's main), tree ${copy}`);

  // CodeQL first: it reads the tree as the CodeQL job reads a fresh checkout, before node_modules is installed and
  // before a build writes into it.
  const local = steps.filter((s) => s.kind === 'local' && (!only || only.has(s.job)));
  local.sort((a, b) => (b.job === 'codeql') - (a.job === 'codeql'));
  const results = [];
  let installed = false;
  for (const s of local) {
    // The copy's own `npm ci`, as every job runs it: a link to this repository's node_modules lies outside the copy,
    // and Turbopack compiles nothing outside its root ("Could not find the Next.js package", the run of 2026-12-13).
    if (!installed && s.job !== 'codeql') {
      console.log('\n=== setup :: npm ci (as every job of ci.yml)');
      if (run(...npm('ci'), { cwd: copy, env }).status !== 0) { console.error('pre-push: npm ci failed in the copy, so no later step can run'); return 2; }
      installed = true;
    }
    console.log(`\n=== ${s.key}`);
    const started = Date.now();
    let status;
    try {
      status = s.run ? await s.run(ctx) : run(...s.cmd(ctx), { cwd: s.job === 'secrets' ? ROOT : copy, env }).status;
    } catch (e) {
      console.error(String(e?.message ?? e));
      status = 1;
    }
    results.push({ key: s.key, status, seconds: Math.round((Date.now() - started) / 1000) });
  }
  const after = repositoryState();
  const moved = Object.keys(before).filter((k) => before[k] !== after[k]);
  if (moved.length) { console.error(`pre-push: the run changed this repository (${moved.join(', ')}); stop and tell the owner`); return 2; }
  console.log('\npre-push summary');
  for (const r of results) console.log(`${r.status === 0 ? 'pass' : `FAIL (exit ${r.status})`}  ${r.seconds}s  ${r.key}`);
  for (const s of steps.filter((x) => x.kind === 'runner')) console.log(`runner only  ${s.key} — ${s.why}`);
  const failed = results.filter((r) => r.status !== 0).length;
  const total = steps.filter((s) => s.kind === 'local').length;
  // The result of a full run, by HEAD: the checklist gate refuses a push block without a full pass on the HEAD it pushes.
  if (!only) {
    mkdirSync(RESULT_DIR, { recursive: true });
    writeFileSync(resultFile(head), `${JSON.stringify({ head, base: localMain, total, passed: results.length - failed, failed: results.filter((r) => r.status !== 0).map((r) => r.key), at: new Date().toISOString() }, null, 2)}\n`);
  }
  console.log(`pre-push: ${results.length - failed} of ${results.length} local steps passed${only ? ` (a partial run${worktree ? ' on the working tree' : ''}: ${results.length} of ${total}; H1b needs the full run)` : ` (all ${total})`}, HEAD ${head.slice(0, 9)}`);
  return failed ? 1 : 0;
}
// The work folder is removed when the run ends, passed or failed.
async function main(argv) {
  const holder = { work: null };
  try {
    return await prepareAndRun(argv, holder);
  } finally {
    if (holder.work) rmSync(holder.work, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`pre-push: ${e?.stack ?? e}`); process.exitCode = 2; });
}
