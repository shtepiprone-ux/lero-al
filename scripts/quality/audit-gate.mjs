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
// The catalog (the cisagov/kev-data mirror) and every reported advisory are read through api.github.com; a report npm could
// not produce, a catalog that cannot be read, is empty or is older than KEV_MAX_AGE_DAYS, and an advisory that cannot be
// read fail closed. Exit 1 on a blocking advisory or a bad exceptions file, 2 when the audit cannot run.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
const ADVISORY_URL = 'https://api.github.com/advisories/';
const REQUEST_TIMEOUT_MS = 15000;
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

/** One GET of api.github.com: a timeout, no redirect (the token never leaves the host), a status other than 200 throws. */
async function githubGet(url, accept, { fetchFn = globalThis.fetch, token } = {}) {
  const headers = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchFn(url, { headers, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (res.status !== 200) throw new Error(`GitHub answered ${res.status} for ${url}`);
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

const isNpmName = (name) => typeof name === 'string' && name.length <= 214 && /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i.test(name);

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
    const ids = advisoryIds(report);
    for (const e of entries) ids.add(e.advisory);
    const read = new Map();
    for (const id of ids) read.set(id, await fetchAdvisory(id, { fetchFn, token })); // one request per advisory id
    const advisoryOf = (id) => { const a = read.get(id); if (!a) throw new Error(`the advisory ${id} was not read`); return a; };
    for (const p of [...withdrawnProblems(entries, advisoryOf), ...importerProblems(entries, (name) => importersOf(root, name))]) { error(`audit-gate: ${p}`); problems.push(p); }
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
