#!/usr/bin/env node
// Dependency audit gate (Task 972 Revision 3, Task 1197). OWASP basis: Vulnerable Dependency Management (automated analysis
// of the dependencies on every change; "handle first any vulnerability listed in the CISA Known Exploited Vulnerabilities
// catalog"; a risk without a fix is accepted only explicitly and revisited when the code changes) and CI/CD Security.
//
//   node scripts/quality/audit-gate.mjs --level <low|moderate|high|critical> [--omit-dev]
//
// Runs `npm audit --json` (with `--omit=dev` when asked) and fails on every advisory at or above the level, like
// `npm audit --audit-level=<level>`, and on every advisory whose CVE is in the CISA Known Exploited Vulnerabilities (KEV)
// catalog, whatever its rating, except an advisory listed in scripts/quality/audit-exceptions.json. Only the owner accepts
// a risk (flow.md, golden rule): each entry names the owner decision, the advisory id, the one package, the vulnerable range
// npm reports, the package's latest version on npm, the files that import the package and an expiry date. The entry stops
// matching, and the gate fails again, when the range changes, when the package publishes a new latest version (a fix may
// exist), when the advisory is withdrawn, when the files that import the package change, or on its expiry date.
// A second source (Task 1119): `npm audit` learns of an advisory only after GitHub has reviewed it, so a run without
// `--omit-dev` also reads the advisories each direct dependency's own GitHub repository publishes. One that names an
// installed npm version (or a range that cannot be read) and that the global database does not hold (404, or 403 and an
// empty list of that id) is judged like any other. Without GITHUB_TOKEN the gate says they were not read; in GitHub Actions
// that fails. A run that read no repository leaves an accepted advisory the database does not hold, and `npm audit` did not
// report, to the run that does.
// The catalog (the cisagov/kev-data mirror) and every advisory are read through api.github.com; a report npm could not
// produce, a catalog that cannot be read, is empty or is older than KEV_MAX_AGE_DAYS, and an advisory, a manifest or a
// repository that cannot be read fail closed. Exit 1 on a blocking advisory or a bad exceptions file, 2 when the audit
// cannot run.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { isEntryPoint } from '../lib/entry-point.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXCEPTIONS_FILE = path.join(ROOT, 'scripts', 'quality', 'audit-exceptions.json');
const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const LEVELS = ['low', 'moderate', 'high', 'critical'];
const FIELDS = ['advisory', 'package', 'range', 'latest', 'decision', 'decidedOn', 'expires'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
// The longest gap between two updates of the catalog in a year was 8.9 days (Task 1197 "## Cause"); a catalog older than this is not read.
export const KEV_MAX_AGE_DAYS = 14;
export const KEV_URL = 'https://api.github.com/repos/cisagov/kev-data/contents/known_exploited_vulnerabilities.json';
const API_HOST = 'https://api.github.com/';
const ADVISORY_URL = `${API_HOST}advisories/`;
const REQUEST_TIMEOUT_MS = 15000;
const CONCURRENT_REPOSITORIES = 8;
const REDIRECTS = [301, 302, 307, 308];
// A package.json `repository` on github.com: a URL of it, `github:owner/repo` or the shorthand `owner/repo`. Only what this
// expression reads reaches a request path (Injection Prevention).
const GITHUB_REPOSITORY = /^(?:(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?github\.com\/|git@github\.com:|github:)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/;
// The alphabet of a GitHub advisory id (docs.github.com/en/code-security/security-advisories); constant, no nested quantifier.
export const GHSA = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;
const CVE = /^CVE-\d{4}-\d{4,}$/;
const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
// A module specifier after `from`, `import` or `import(`, `require(`: one constant expression, never built from a package name.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)(['"`])([^'"`\n]+)\1/g;

/** `--level <level>` (required) and `--omit-dev`; anything else is refused. */
export function parseArgs(argv) {
  let level = null;
  let omitDev = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--level') level = argv[++i];
    else if (argv[i] === '--omit-dev') omitDev = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!LEVELS.includes(level)) throw new Error(`--level must be one of ${LEVELS.join(', ')}`);
  return { level, omitDev };
}

/** Problems with the exceptions file: every entry complete, dated, decided by the owner, with its importers, one entry per advisory. */
export function exceptionProblems(file) {
  if (!Array.isArray(file?.exceptions)) return ['audit-exceptions.json has no "exceptions" array'];
  const out = [];
  const seen = new Set();
  for (const e of file.exceptions) {
    const missing = FIELDS.filter((f) => typeof e?.[f] !== 'string' || !e[f]);
    if (missing.length) { out.push(`${e?.advisory ?? '?'}: missing ${missing.join(', ')}`); continue; }
    if (!Array.isArray(e.importers) || e.importers.some((p) => typeof p !== 'string' || !p)) { out.push(`${e.advisory}: importers must be an array of repository paths (empty when no file imports the package)`); continue; }
    if (!GHSA.test(e.advisory)) out.push(`${e.advisory}: not a GHSA advisory id`);
    else if (!/^O\d+-\d+$/.test(e.decision)) out.push(`${e.advisory}: decision "${e.decision}" is not an owner decision O<task>-<n>`);
    else if (!DATE.test(e.expires) || !DATE.test(e.decidedOn) || Number.isNaN(Date.parse(e.expires)) || Number.isNaN(Date.parse(e.decidedOn))) out.push(`${e.advisory}: decidedOn and expires must be dates YYYY-MM-DD`);
    else if (seen.has(e.advisory)) out.push(`${e.advisory}: listed twice`);
    seen.add(e.advisory);
  }
  return out;
}

/**
 * The CVE ids of the CISA KEV catalog text, with its version and release date. Fails closed (throws) on text that is not JSON,
 * a catalog without entries, an entry without a CVE id, a missing or bad `dateReleased`, and a release older than KEV_MAX_AGE_DAYS.
 */
export function kevCatalog(text, now = Date.now()) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('the KEV catalog is not JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.vulnerabilities) || !data.vulnerabilities.length) {
    throw new Error('the KEV catalog has no vulnerabilities entries');
  }
  const cves = new Set();
  for (const v of data.vulnerabilities) {
    if (typeof v?.cveID !== 'string' || !CVE.test(v.cveID)) throw new Error('a KEV catalog entry has no valid cveID');
    cves.add(v.cveID);
  }
  const released = Date.parse(data.dateReleased);
  if (typeof data.dateReleased !== 'string' || Number.isNaN(released)) throw new Error('the KEV catalog has no valid dateReleased');
  if (now - released > KEV_MAX_AGE_DAYS * DAY_MS) throw new Error(`the KEV catalog released ${data.dateReleased} is older than ${KEV_MAX_AGE_DAYS} days`);
  return { cves, version: typeof data.catalogVersion === 'string' ? data.catalogVersion : 'unknown', released: data.dateReleased };
}

/** The advisories of an `npm audit --json` report, one per advisory id and package; throws on a report npm could not produce. */
function collectAdvisories(report) {
  if (!report || typeof report !== 'object' || report.error || !report.vulnerabilities || typeof report.vulnerabilities !== 'object') {
    throw new Error(`npm audit produced no report${report?.error ? `: ${report.error.code ?? ''} ${report.error.summary ?? ''}` : ''}`);
  }
  const advisories = new Map();
  for (const entry of Object.values(report.vulnerabilities)) {
    for (const via of entry?.via ?? []) {
      if (!via || typeof via !== 'object') continue; // a package name: that package's own entry carries the advisory
      if (!(via.severity in RANK)) throw new Error(`npm audit reported an unknown severity "${via.severity}" for ${via.name}`);
      const id = String(via.url ?? via.source).split('/').pop();
      advisories.set(`${id} ${via.name}`, { id, name: via.name, severity: via.severity, range: via.range, title: via.title });
    }
  }
  return advisories;
}

/** The advisory ids of a report (every severity): the ones `cveOf` is asked for. */
export function advisoryIds(report) {
  return new Set([...collectAdvisories(report).values()].map((a) => a.id));
}

/**
 * The advisories of an `npm audit --json` report, split into blocking and accepted: every advisory at or above `level`, and
 * every advisory whose CVE (`cveOf(id)`: a CVE id or null) is in `kev`, a Set of the catalog's CVE ids, whatever its severity.
 * A KEV advisory no owner decision accepts blocks with the catalog as its reason.
 */
export function auditFindings(report, exceptions, { level, now = Date.now(), latestOf, kev, cveOf }) {
  if (!(kev instanceof Set) || typeof cveOf !== 'function') throw new Error('the KEV catalog and the advisory reader are required: without them an exploited advisory would pass');
  const advisories = collectAdvisories(report);
  const blocking = [];
  const accepted = [];
  for (const a of advisories.values()) {
    const cve = cveOf(a.id); // asked for every advisory, below the level too; a throw fails the gate closed
    if (cve !== null && !(typeof cve === 'string' && CVE.test(cve))) throw new Error(`the advisory reader gave no CVE id or null for ${a.id}`);
    const exploited = cve !== null && kev.has(cve);
    if (!exploited && RANK[a.severity] < RANK[level]) continue;
    const e = exceptions.find((x) => x.advisory === a.id && x.package === a.name);
    let reason = null;
    if (!e) reason = exploited ? `listed in the CISA Known Exploited Vulnerabilities catalog (${cve})` : 'no owner decision accepts it';
    else if (now >= Date.parse(`${e.expires}T00:00:00Z`)) reason = `the acceptance ${e.decision} expired on ${e.expires}`;
    else if (e.range !== a.range) reason = `the advisory range is now "${a.range}", ${e.decision} accepted "${e.range}"`;
    else {
      const current = latestOf(a.name);
      if (current !== e.latest) reason = `${a.name} latest on npm is now ${current ?? 'unknown'}, ${e.decision} accepted it at ${e.latest}: a fix may exist`;
    }
    (reason ? blocking : accepted).push({ ...a, cve, exploited, reason, decision: e?.decision });
  }
  return { blocking, accepted };
}

/** An accepted advisory that GitHub has withdrawn: its acceptance has no basis left (`advisoryOf(id)` gives the advisory). */
export function withdrawnProblems(exceptions, advisoryOf) {
  const out = [];
  for (const e of exceptions) {
    const withdrawnAt = advisoryOf(e.advisory)?.withdrawn_at;
    if (withdrawnAt) out.push(`${e.advisory}: withdrawn on ${String(withdrawnAt).slice(0, 10)}: remove the entry`);
  }
  return out;
}

const sameList = (a, b) => {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((p, i) => p === y[i]);
};

/** An accepted advisory whose reachability analysis rests on files that no longer are the files importing its package. */
export function importerProblems(exceptions, importersOf) {
  const out = [];
  for (const e of exceptions) {
    if (!sameList(e.importers, importersOf(e.package))) out.push(`${e.advisory}: the files that import ${e.package} changed: revisit the reachability analysis`);
  }
  return out;
}

/**
 * The sorted repository-relative paths of the files under `src` and `scripts` of `root` (`node_modules` skipped) that import or
 * require `name` or a path under it. The specifier is found by one constant expression and compared as a string.
 */
export function importersOf(root, name) {
  const found = [];
  const walk = (rel) => {
    // No catch: a missing or unreadable folder is a scan that read nothing, never a folder with no importer (the gate exits 2).
    const entries = readdirSync(`${root}/${rel}`, { withFileTypes: true });
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(child); continue; }
      if (!entry.isFile() || !CODE_FILE.test(entry.name)) continue;
      const text = readFileSync(`${root}/${child}`, 'utf8');
      for (const m of text.matchAll(SPECIFIER)) {
        const spec = m[2];
        if (spec === name || spec.startsWith(`${name}/`)) { found.push(child); break; }
      }
    }
  };
  walk('src');
  walk('scripts');
  return found.sort();
}

/** A copy of the environment without the GitHub tokens: npm needs none, and the gate keeps them from a program it starts. */
export function npmEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    const upper = key.toUpperCase();
    if (upper !== 'GITHUB_TOKEN' && upper !== 'GH_TOKEN') out[key] = value;
  }
  return out;
}

const apiHeaders = (accept, token) => ({ Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) });

/**
 * GitHub's own words for a refusal, as the end of the error: the answer's `message`, the token masked and every control
 * character taken out (they are another system's words and reach a log), cut to 200. An answer without one adds nothing.
 */
async function githubMessage(res, token) {
  let message;
  try { message = JSON.parse(await res.text())?.message; } catch { return ''; }
  if (typeof message !== 'string' || !message) return '';
  const masked = token ? message.replaceAll(token, '[token]') : message; // before the cut, so no half of it is left
  return `: ${masked.replace(/\p{Cc}+/gu, ' ').slice(0, 200)}`;
}

/** One GET of api.github.com: a timeout, no redirect (the token never leaves the host), a status other than 200 throws. */
async function githubGet(url, accept, { fetchFn = globalThis.fetch, token } = {}) {
  const res = await fetchFn(url, { headers: apiHeaders(accept, token), redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (res.status !== 200) throw Object.assign(new Error(`GitHub answered ${res.status} for ${url}${await githubMessage(res, token)}`), { status: res.status });
  return res.text();
}

/** The text of the CISA KEV catalog, as cisagov/kev-data mirrors it. */
export function fetchKevCatalog(options) {
  return githubGet(KEV_URL, 'application/vnd.github.raw+json', options);
}

/** One advisory of the GitHub Advisory Database; the id is checked against the GHSA format before it reaches a request path. */
export async function fetchAdvisory(id, options) {
  if (typeof id !== 'string' || !GHSA.test(id)) throw new Error(`${JSON.stringify(id) ?? 'undefined'} is not a GHSA advisory id`);
  let advisory;
  try { advisory = JSON.parse(await githubGet(`${ADVISORY_URL}${id}`, 'application/vnd.github+json', options)); } catch (err) {
    if (err instanceof SyntaxError) throw new Error(`the advisory ${id} answer is not JSON`);
    throw err;
  }
  if (!advisory || typeof advisory !== 'object' || advisory.ghsa_id !== id) throw new Error(`the answer is not the advisory ${id}`);
  if (advisory.cve_id !== null && !(typeof advisory.cve_id === 'string' && CVE.test(advisory.cve_id))) throw new Error(`the advisory ${id} has no valid cve_id`);
  if (advisory.withdrawn_at !== null && typeof advisory.withdrawn_at !== 'string') throw new Error(`the advisory ${id} has no withdrawn_at`);
  return advisory;
}

/**
 * Whether the database's list of one id is empty: the second question after a 403, which a rate limit answers too, so alone
 * it never means "not there". The list names reviewed advisories only, as `npm audit` does. A status other than 200 throws.
 */
async function notListed(id, options) {
  const text = await githubGet(`${API_HOST}advisories?ghsa_id=${id}`, 'application/vnd.github+json', options);
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) && list.length === 0;
  } catch { return false; }
}

const isNpmName = (name) => typeof name === 'string' && name.length <= 214 && /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i.test(name);

/**
 * The GitHub repositories of the direct dependencies of `root`, and the names of the dependencies that name none. A manifest
 * that cannot be read, and a tree in which no dependency names a repository, throw: nothing read is not nothing to report.
 */
function directRepositories(root) {
  const json = (file) => JSON.parse(readFileSync(`${root}/${file}`, 'utf8'));
  const pkg = json('package.json');
  const repositories = new Set();
  const uncovered = [];
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies })) {
    const { repository } = json(`node_modules/${name}/package.json`);
    const url = typeof repository === 'string' ? repository : repository?.url;
    const [, owner, last] = (typeof url === 'string' && GITHUB_REPOSITORY.exec(url)) || [];
    const repo = last?.endsWith('.git') ? last.slice(0, -4) : last;
    if (!repo || repo === '.' || repo === '..') uncovered.push(name);
    else repositories.add(`${owner}/${repo}`.toLowerCase());
  }
  if (!repositories.size) throw new Error('no direct dependency names a GitHub repository: the maintainers\' advisories cannot be read');
  return { repositories: [...repositories], uncovered };
}

/**
 * One page of a repository's advisory list and the address of the next one. One redirect (a renamed repository) and every
 * next page are followed only to api.github.com, so the token goes nowhere else.
 */
async function advisoryPage(url, { fetchFn, token }) {
  const get = (address) => {
    if (!address.startsWith(API_HOST)) throw new Error(`GitHub pointed ${url} to an address outside ${API_HOST}`);
    return fetchFn(address, { headers: apiHeaders('application/vnd.github+json', token), redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  };
  let res = await get(url);
  const location = REDIRECTS.includes(res.status) ? res.headers.get('location') : null;
  if (location) res = await get(new URL(location, url).href);
  if (res.status !== 200) throw new Error(`GitHub answered ${res.status} for ${url}`);
  let list;
  try { list = JSON.parse(await res.text()); } catch { list = null; }
  if (!Array.isArray(list)) throw new Error(`the answer for ${url} is no list`);
  return { list, next: /<([^<>]*)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1] };
}

/** Every published advisory of the repositories, CONCURRENT_REPOSITORIES of them at a time. */
async function publishedAdvisories(repositories, options) {
  const found = [];
  const readAll = async (repository) => {
    for (let url = `${API_HOST}repos/${repository}/security-advisories?state=published&per_page=100`; url;) {
      const { list, next } = await advisoryPage(url, options);
      found.push(...list);
      url = next;
    }
  };
  for (let i = 0; i < repositories.length; i += CONCURRENT_REPOSITORIES) await Promise.all(repositories.slice(i, i + CONCURRENT_REPOSITORIES).map(readAll));
  return found;
}

/** The versions of every package the lockfile installs; an alias counts under its `name`. */
function installedVersions(root) {
  const { packages } = JSON.parse(readFileSync(`${root}/package-lock.json`, 'utf8'));
  const installed = new Map();
  for (const [location, entry] of Object.entries(packages ?? {})) {
    const at = location.lastIndexOf('node_modules/');
    if (at < 0 || !entry.version) continue;
    const name = entry.name ?? location.slice(at + 'node_modules/'.length);
    installed.set(name, [...(installed.get(name) ?? []), entry.version]);
  }
  if (!installed.size) throw new Error('package-lock.json holds no packages');
  return installed;
}

/**
 * Whether one of `versions` is in a range a maintainer typed. A comma joins comparators only, so every part starts with one;
 * a part without one, a range semver cannot parse and a range no version meets all count: unreadable is never "not affected".
 */
function inRange(text, versions) {
  const parts = String(text ?? '').split(',').map((part) => part.trim());
  if (!parts.every((part) => /^[<>=]/.test(part))) return true;
  const range = parts.join(' ');
  const options = { includePrerelease: true };
  try {
    return semver.minVersion(range, options) === null || versions.some((version) => semver.satisfies(version, range, options));
  } catch {
    return true;
  }
}

/** The installed npm packages one advisory affects, as [name, range]; the range is every range the advisory gives the package. */
function affected(advisory, installed) {
  const ranges = new Map();
  const hit = new Set();
  for (const v of advisory.vulnerabilities ?? []) {
    const name = v?.package?.ecosystem === 'npm' ? v.package.name : null;
    if (!installed.has(name)) continue;
    // the text is another person's: without control characters it cannot start a log line of its own
    const range = String(v.vulnerable_version_range ?? '').replace(/\p{Cc}+/gu, ' ');
    ranges.set(name, ranges.has(name) ? `${ranges.get(name)} || ${range}` : range);
    if (inRange(v.vulnerable_version_range, installed.get(name))) hit.add(name);
  }
  return [...hit].map((name) => [name, ranges.get(name)]);
}

/**
 * The whole gate, with every outside effect given: `argv`, the parsed exceptions `file`, the repository `root`, the environment
 * `env`, `spawn` (spawnSync's signature: npm), `fetchFn` (api.github.com), the clock `now` and the two output functions.
 * Returns the exit code (0, 1 or 2) and never calls `process.exit`; a throw of any step fails closed with 2.
 */
export async function runGate({ argv, file, root, env, spawn, fetchFn, now, log, error }) {
  // npm starts with the environment without the GitHub tokens (npmEnv), whoever calls it
  const npm = (args) => spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, shell: process.platform === 'win32', windowsHide: true, env: npmEnv(env) });
  const latestOnNpm = (name) => {
    if (!isNpmName(name)) return null; // names reach a shell on Windows (OS Command Injection Defense)
    const r = npm(['view', name, 'dist-tags.latest']);
    return r.status === 0 ? r.stdout.trim() || null : null;
  };
  try {
    let args;
    try { args = parseArgs(argv); } catch (err) { error(`audit-gate: ${err.message}`); return 2; }
    const problems = exceptionProblems(file);
    for (const p of problems) error(`audit-gate: ${p}`);
    const r = npm(['audit', '--json', ...(args.omitDev ? ['--omit=dev'] : [])]);
    let report;
    try { report = JSON.parse(r.stdout); } catch { error(`audit-gate: npm audit gave no JSON (exit ${r.status}): ${(r.stderr || '').trim().slice(0, 300)}`); return 2; }
    const token = env.GITHUB_TOKEN;
    const kev = kevCatalog(await fetchKevCatalog({ fetchFn, token }), now);
    log(`KEV catalog ${kev.version} released ${kev.released}: ${kev.cves.size} entries`);
    const entries = problems.length ? [] : file.exceptions;
    const reported = advisoryIds(report);
    // The maintainers' own advisories. Not with --omit-dev: every job runs the gate both ways, and the full run holds the other.
    let published = [];
    let installed = new Map();
    if (!args.omitDev) {
      if (!token) {
        const unread = 'audit-gate: the maintainers\' advisories were not read: no GITHUB_TOKEN';
        if (env.GITHUB_ACTIONS === 'true') { error(unread); return 2; }
        log(unread);
      } else {
        const { repositories, uncovered } = directRepositories(root);
        if (uncovered.length) log(`maintainers' advisories: not covered (no github.com repository): ${uncovered.join(', ')}`);
        published = await publishedAdvisories(repositories, { fetchFn, token });
        installed = installedVersions(root);
        log(`maintainers' advisories: ${repositories.length} repositories read`);
      }
    }
    const own = new Map(published.map((a) => [a.ghsa_id, a]));
    const read = new Map();
    const pending = new Set();
    // Without the token in GitHub Actions the gate has returned above, so these two say whether the repositories were read.
    const repositoriesRead = !args.omitDev && Boolean(token);
    const left = new Set();
    // One request per advisory id. An advisory npm did not report and the global database does not hold yet (404, or 403 and
    // an empty list of that id: what the job's token got, Task 1119 Revision 3) is read from the repository that published
    // it; a run that read none leaves it (only an exception asks for one) to the run that does.
    const readAdvisory = async (id) => {
      if (read.has(id)) return;
      try { read.set(id, await fetchAdvisory(id, { fetchFn, token })); } catch (err) {
        if (reported.has(id)) throw err;
        if (err.status !== 404 && !(err.status === 403 && await notListed(id, { fetchFn, token }))) throw err;
        if (own.has(id)) {
          read.set(id, own.get(id));
          pending.add(id);
        } else if (!repositoriesRead) left.add(id);
        else throw err;
      }
    };
    for (const id of new Set([...reported, ...entries.map((e) => e.advisory)])) await readAdvisory(id);
    for (const id of left) log(`audit-gate: ${id} is not in the global database and this run read no repository: its acceptance is left to the run that does`);
    for (const advisory of published) {
      const id = advisory.ghsa_id;
      const hits = affected(advisory, installed);
      if (!hits.length || reported.has(id)) continue; // what npm audit reports keeps its reviewed range
      await readAdvisory(id);
      if (!pending.has(id) || advisory.withdrawn_at) continue;
      const severity = advisory.severity === 'medium' ? 'moderate' : advisory.severity ?? 'critical';
      for (const [name, range] of hits) report.vulnerabilities[`${id} ${name}`] = { via: [{ name, range, severity, url: `https://github.com/advisories/${id}` }] };
    }
    const advisoryOf = (id) => { const a = read.get(id); if (!a) throw new Error(`the advisory ${id} was not read`); return a; };
    const answered = entries.filter((e) => !left.has(e.advisory)); // the run that reads the repositories asks about the others
    for (const p of [...withdrawnProblems(answered, advisoryOf), ...importerProblems(entries, (name) => importersOf(root, name))]) { error(`audit-gate: ${p}`); problems.push(p); }
    const result = auditFindings(report, problems.length ? [] : file.exceptions, { level: args.level, now, latestOf: latestOnNpm, kev: kev.cves, cveOf: (id) => advisoryOf(id).cve_id });
    const scope = args.omitDev ? 'production dependencies' : 'every dependency';
    for (const a of result.accepted) log(`accepted by ${a.decision}: ${a.id} ${a.name} ${a.range} (${a.severity})`);
    for (const b of result.blocking) log(`BLOCKING: ${b.id} ${b.name} ${b.range} (${b.severity}) — ${b.reason}`);
    log(`audit-gate: ${scope}, level ${args.level}: ${result.blocking.length} blocking, ${result.accepted.length} accepted by an owner decision`);
    return result.blocking.length || problems.length ? 1 : 0;
  } catch (err) {
    error(`audit-gate: ${err.message}`);
    return 2;
  }
}

async function main() {
  const file = JSON.parse(readFileSync(EXCEPTIONS_FILE, 'utf8'));
  return runGate({ argv: process.argv.slice(2), file, root: ROOT, env: process.env, spawn: spawnSync, fetchFn: globalThis.fetch, now: Date.now(), log: console.log, error: console.error });
}

if (isEntryPoint(import.meta.url)) {
  main().then((code) => process.exit(code), (err) => { console.error(`audit-gate: ${err.message}`); process.exit(2); });
}
