// The dependency audit gate (Task 972 Revision 3, owner decision O972-3; Task 1197). Every advisory at or above the level
// fails, and so does every advisory whose CVE is in the CISA Known Exploited Vulnerabilities (KEV) catalog, whatever its
// rating, except one that a committed owner decision accepts while its range, the package's latest version and its expiry
// date all still match; a report npm could not produce, an unreadable catalog or an unreadable advisory fails closed. An
// accepted advisory is reported when it is withdrawn or when the files that import its package change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  advisoryIds, auditFindings, exceptionProblems, fetchAdvisory, fetchKevCatalog, importerProblems, importersOf, kevCatalog,
  KEV_URL, npmEnv, parseArgs, runGate, withdrawnProblems,
} from './audit-gate.mjs';

const advisory = (id, name, severity, range) => ({
  source: 1, name, dependency: name, title: `${name} advisory`, url: `https://github.com/advisories/${id}`, severity, range,
});
const report = (...advisories) => {
  const vulnerabilities = {};
  for (const a of advisories) vulnerabilities[a.name] = { name: a.name, severity: a.severity, via: [a], effects: [], nodes: [`node_modules/${a.name}`] };
  // a package that is vulnerable only through another one carries the name, not the advisory
  if (advisories[0]) vulnerabilities.consumer = { name: 'consumer', severity: advisories[0].severity, via: [advisories[0].name], effects: [], nodes: ['node_modules/consumer'] };
  return { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: {} } };
};
const PICO = advisory('GHSA-fc5q-39xc-vjpf', 'picomatch', 'high', '<=4.0.7');
const EXCEPTION = { advisory: 'GHSA-fc5q-39xc-vjpf', package: 'picomatch', range: '<=4.0.7', latest: '4.0.7', decision: 'O972-3', decidedOn: '2026-11-17', expires: '2026-12-17', importers: [] };
const NOW = Date.parse('2026-11-17T18:00:00Z');
const latest = (versions) => (name) => versions[name] ?? null;
const noCve = () => null;
const run = (rep, { level = 'high', exceptions = [EXCEPTION], now = NOW, versions = { picomatch: '4.0.7' }, kev = new Set(), cveOf = noCve } = {}) =>
  auditFindings(rep, exceptions, { level, now, latestOf: latest(versions), kev, cveOf });

// the shape of the catalog (cisa.gov/known-exploited-vulnerabilities-catalog, mirrored by cisagov/kev-data)
const catalog = (released, cves = ['CVE-2025-55182', 'CVE-2024-0001']) => JSON.stringify({
  title: 'CISA Catalog of Known Exploited Vulnerabilities', catalogVersion: '2026.12.11', dateReleased: released, count: cves.length,
  vulnerabilities: cves.map((cveID) => ({ cveID, vendorProject: 'v', product: 'p' })),
});
const DAY = 86400000;
const RELEASED = '2026-11-16T15:05:13.000Z';
const KEV_ID = 'GHSA-fv66-9v8q-g76r';
const KEV_CVE = 'CVE-2025-55182';
const KEV_SET = new Set([KEV_CVE]);

// ---- the rules that stay (Task 972) -------------------------------------------------------------------------------------

test('an advisory an owner decision accepts passes while its range, latest version and date match', () => {
  const r = run(report(PICO));
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(r.accepted.map((a) => a.id), ['GHSA-fc5q-39xc-vjpf']);
});

test('any other advisory at or above the level blocks', () => {
  const other = advisory('GHSA-aaaa-bbbb-cccc', 'left-pad', 'critical', '<1.3.1');
  const r = run(report(PICO, other));
  assert.deepEqual(r.blocking.map((b) => b.id), ['GHSA-aaaa-bbbb-cccc']);
});

test('the level decides which severities count', () => {
  const moderate = advisory('GHSA-mmmm-mmmm-mmmm', 'mod', 'moderate', '<2.0.0');
  assert.deepEqual(run(report(moderate)).blocking, []);
  assert.deepEqual(run(report(moderate), { level: 'moderate' }).blocking.map((b) => b.id), ['GHSA-mmmm-mmmm-mmmm']);
  assert.deepEqual(run(report(advisory('GHSA-llll-llll-llll', 'low', 'low', '<1.0.0')), { level: 'low' }).blocking.length, 1);
});

test('the exception ends on its expiry date', () => {
  const r = run(report(PICO), { now: Date.parse('2026-12-17T00:00:00Z') });
  assert.equal(r.blocking.length, 1);
  assert.match(r.blocking[0].reason, /expired/);
});

test('the exception ends when the advisory range changes', () => {
  const r = run(report(advisory('GHSA-fc5q-39xc-vjpf', 'picomatch', 'high', '<4.0.8')));
  assert.equal(r.blocking.length, 1);
  assert.match(r.blocking[0].reason, /range/);
});

test('the exception ends when the package publishes a new latest version (a fix may exist)', () => {
  const r = run(report(PICO), { versions: { picomatch: '4.0.8' } });
  assert.equal(r.blocking.length, 1);
  assert.match(r.blocking[0].reason, /latest/);
  assert.match(run(report(PICO), { versions: {} }).blocking[0].reason, /latest/);
});

test('the exception names one package: the same advisory id on another package blocks', () => {
  const r = run(report(advisory('GHSA-fc5q-39xc-vjpf', 'micromatch', 'high', '<=4.0.7')));
  assert.equal(r.blocking.length, 1);
});

test('a report npm could not produce fails closed', () => {
  assert.throws(() => run({ error: { code: 'ENOAUDIT', summary: 'network' } }), /npm audit/);
  assert.throws(() => run({}), /npm audit/);
  assert.throws(() => run(null), /npm audit/);
  assert.throws(() => run({ vulnerabilities: { x: { via: [{ url: 'https://github.com/advisories/GHSA-zzzz-zzzz-zzzz', name: 'x', severity: 'severe', range: '*' }] } } }), /severity/);
});

test('an unknown level is refused', () => {
  assert.throws(() => parseArgs(['--level', 'severe']), /level/);
  assert.throws(() => parseArgs([]), /level/);
  assert.deepEqual(parseArgs(['--level', 'high', '--omit-dev']), { level: 'high', omitDev: true });
  assert.deepEqual(parseArgs(['--level', 'moderate']), { level: 'moderate', omitDev: false });
  assert.throws(() => parseArgs(['--level', 'high', '--force']), /argument/);
});

test('an exception entry must be complete, dated, owner-decided and carry its importers', () => {
  assert.deepEqual(exceptionProblems({ exceptions: [EXCEPTION] }), []);
  assert.deepEqual(exceptionProblems({ exceptions: [{ ...EXCEPTION, importers: ['src/a.ts', 'scripts/b.mjs'] }] }), []);
  assert.equal(exceptionProblems({ exceptions: [{ ...EXCEPTION, decision: 'Opus' }] }).length, 1);
  assert.equal(exceptionProblems({ exceptions: [{ ...EXCEPTION, expires: 'soon' }] }).length, 1);
  assert.equal(exceptionProblems({ exceptions: [{ ...EXCEPTION, latest: undefined }] }).length, 1);
  assert.equal(exceptionProblems({ exceptions: [EXCEPTION, EXCEPTION] }).length, 1);
  assert.equal(exceptionProblems({}).length, 1);
  // Task 1197: the importers are recorded, repository paths; the advisory id is a GHSA id (it becomes a request path)
  assert.match(exceptionProblems({ exceptions: [{ ...EXCEPTION, importers: undefined }] }).join(), /importers/);
  assert.match(exceptionProblems({ exceptions: [{ ...EXCEPTION, importers: 'src/a.ts' }] }).join(), /importers/);
  assert.match(exceptionProblems({ exceptions: [{ ...EXCEPTION, importers: [''] }] }).join(), /importers/);
  assert.match(exceptionProblems({ exceptions: [{ ...EXCEPTION, advisory: '../../orgs' }] }).join(), /GHSA/);
});

// ---- AC1: a known exploited advisory blocks at every level ----------------------------------------------------------------

const KEV_MODERATE = advisory(KEV_ID, 'react-server-dom-webpack', 'moderate', '<19.0.1');
const KEV_EXCEPTION = { advisory: KEV_ID, package: 'react-server-dom-webpack', range: '<19.0.1', latest: '19.0.1', decision: 'O1197-9', decidedOn: '2026-12-15', expires: '2027-01-14', importers: [] };

test('a KEV advisory below the level blocks', () => {
  for (const level of ['critical', 'high', 'moderate', 'low']) {
    const r = run(report(KEV_MODERATE), { level, exceptions: [], kev: KEV_SET, cveOf: () => KEV_CVE });
    assert.equal(r.blocking.length, 1, `level ${level}`);
    assert.equal(r.blocking[0].id, KEV_ID);
    assert.match(r.blocking[0].reason, /listed in the CISA Known Exploited Vulnerabilities catalog \(CVE-2025-55182\)/);
  }
  // a low advisory too, and one at the level (the reason names the catalog, not only the missing decision)
  assert.equal(run(report(advisory(KEV_ID, 'x', 'low', '*')), { exceptions: [], kev: KEV_SET, cveOf: () => KEV_CVE }).blocking.length, 1);
  assert.match(run(report(advisory(KEV_ID, 'x', 'critical', '*')), { exceptions: [], kev: KEV_SET, cveOf: () => KEV_CVE }).blocking[0].reason, /Known Exploited/);
});

test('an advisory below the level not in KEV passes', () => {
  const moderate = advisory('GHSA-mmmm-mmmm-mmmm', 'mod', 'moderate', '<2.0.0');
  assert.deepEqual(run(report(moderate), { kev: KEV_SET, cveOf: () => 'CVE-2020-0001' }).blocking, []);
  assert.deepEqual(run(report(moderate), { kev: KEV_SET, cveOf: noCve }).blocking, []); // an advisory with no CVE cannot be in the catalog
  // at the level it still blocks, as before
  assert.equal(run(report(moderate), { level: 'moderate', kev: KEV_SET, cveOf: noCve }).blocking.length, 1);
});

test('an owner exception still accepts a KEV advisory, on the same terms as any other', () => {
  const opts = { exceptions: [KEV_EXCEPTION], versions: { 'react-server-dom-webpack': '19.0.1' }, kev: KEV_SET, cveOf: () => KEV_CVE };
  const r = run(report(KEV_MODERATE), opts);
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(r.accepted.map((a) => a.id), [KEV_ID]);
  assert.match(run(report(KEV_MODERATE), { ...opts, now: Date.parse('2027-01-14T00:00:00Z') }).blocking[0].reason, /expired/);
  assert.match(run(report(KEV_MODERATE), { ...opts, versions: {} }).blocking[0].reason, /latest/);
});

test('cveOf is asked for every reported advisory, below the level too', () => {
  const asked = [];
  run(report(PICO, advisory('GHSA-mmmm-mmmm-mmmm', 'mod', 'low', '<2.0.0')), { cveOf: (id) => { asked.push(id); return null; } });
  assert.deepEqual(asked.sort(), ['GHSA-fc5q-39xc-vjpf', 'GHSA-mmmm-mmmm-mmmm']);
});

// ---- AC2: fail closed -------------------------------------------------------------------------------------------------------

test('kevCatalog reads a fresh catalog: the CVE ids, the version and the release date', () => {
  const c = kevCatalog(catalog(RELEASED), Date.parse(RELEASED) + 13 * DAY);
  assert.deepEqual([...c.cves].sort(), ['CVE-2024-0001', 'CVE-2025-55182']);
  assert.equal(c.version, '2026.12.11');
  assert.equal(c.released, RELEASED);
  assert.doesNotThrow(() => kevCatalog(catalog(RELEASED), Date.parse(RELEASED) + 14 * DAY)); // KEV_MAX_AGE_DAYS = 14 is still fresh
});

test('kevCatalog fails closed on an empty, unparseable, partial or stale catalog', () => {
  const now = Date.parse(RELEASED) + DAY;
  assert.throws(() => kevCatalog('', now), /catalog/);
  assert.throws(() => kevCatalog('not json', now), /catalog/);
  assert.throws(() => kevCatalog('{}', now), /catalog/);
  assert.throws(() => kevCatalog('[]', now), /catalog/);
  assert.throws(() => kevCatalog('null', now), /catalog/);
  assert.throws(() => kevCatalog('{"vulnerabilities":[]}', now), /entries/);
  assert.throws(() => kevCatalog(JSON.stringify({ vulnerabilities: [{ cveID: KEV_CVE }] }), now), /dateReleased/); // no release date
  assert.throws(() => kevCatalog(catalog('yesterday'), now), /dateReleased/);
  assert.throws(() => kevCatalog(catalog(undefined), now), /dateReleased/);
  assert.throws(() => kevCatalog(catalog(RELEASED, ['not a cve']), now), /cveID/);
  assert.throws(() => kevCatalog(JSON.stringify({ dateReleased: RELEASED, vulnerabilities: [{}] }), now), /cveID/);
  assert.throws(() => kevCatalog(catalog(RELEASED), Date.parse(RELEASED) + 15 * DAY), /older than 14 days/);
});

test('auditFindings fails closed when an advisory cannot be read, and needs the catalog and the reader', () => {
  assert.throws(() => run(report(PICO), { cveOf: () => { throw new Error('GitHub answered 403'); } }), /403/);
  assert.throws(() => run(report(PICO), { cveOf: () => undefined }), /CVE/);
  assert.throws(() => run(report(PICO), { cveOf: () => 'not-a-cve' }), /CVE/);
  assert.throws(() => auditFindings(report(PICO), [], { level: 'high', now: NOW, latestOf: latest({}) }), /catalog/);
  assert.throws(() => auditFindings(report(PICO), [], { level: 'high', now: NOW, latestOf: latest({}), kev: KEV_SET }), /catalog/);
  assert.throws(() => auditFindings(report(PICO), [], { level: 'high', now: NOW, latestOf: latest({}), kev: [KEV_CVE], cveOf: noCve }), /catalog/);
});

test('advisoryIds lists the advisories of a report, and refuses a report auditFindings would refuse', () => {
  assert.deepEqual([...advisoryIds(report(PICO, KEV_MODERATE))].sort(), ['GHSA-fc5q-39xc-vjpf', KEV_ID]);
  assert.throws(() => advisoryIds({}), /npm audit/);
  assert.throws(() => advisoryIds(null), /npm audit/);
});

// a stubbed fetch: the gate never reaches the network in a test
const stub = (status, body, calls = []) => async (url, init) => { calls.push({ url, init }); return { status, text: async () => body }; };
const advisoryBody = (over = {}) => JSON.stringify({ ghsa_id: KEV_ID, cve_id: KEV_CVE, withdrawn_at: null, ...over });

test('fetchAdvisory reads one advisory from api.github.com with a timeout, and sends the token only as a header', async () => {
  const calls = [];
  const a = await fetchAdvisory(KEV_ID, { fetchFn: stub(200, advisoryBody(), calls), token: 'TOKEN-VALUE' });
  assert.equal(a.cve_id, KEV_CVE);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.github.com/advisories/${KEV_ID}`);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer TOKEN-VALUE');
  assert.ok(!calls[0].url.includes('TOKEN-VALUE'));
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[0].init.redirect, 'error');
  const anonymous = [];
  await fetchAdvisory(KEV_ID, { fetchFn: stub(200, advisoryBody(), anonymous) });
  assert.equal('Authorization' in anonymous[0].init.headers, false);
});

test('fetchAdvisory refuses an id that is not in GHSA format before any request', async () => {
  const calls = [];
  for (const id of ['', '../../orgs/x', 'GHSA-aaaa-bbbb-cccc', 'ghsa-fv66-9v8q-g76r', `${KEV_ID}/../x`, `${KEV_ID}?x=1`, '12345', undefined, null]) {
    await assert.rejects(() => fetchAdvisory(id, { fetchFn: stub(200, advisoryBody(), calls) }), /GHSA/, String(id));
  }
  assert.equal(calls.length, 0);
});

test('fetchAdvisory and fetchKevCatalog throw on a status other than 200 and on an unusable answer', async () => {
  for (const status of [301, 401, 403, 404, 429, 500, 503]) {
    const names = (err) => err instanceof Error && err.message.includes(`answered ${status} `);
    await assert.rejects(() => fetchAdvisory(KEV_ID, { fetchFn: stub(status, advisoryBody()) }), names, `advisory ${status}`);
    await assert.rejects(() => fetchKevCatalog({ fetchFn: stub(status, catalog(RELEASED)) }), names, `catalog ${status}`);
  }
  await assert.rejects(() => fetchAdvisory(KEV_ID, { fetchFn: stub(200, '') }), /advisory/);
  await assert.rejects(() => fetchAdvisory(KEV_ID, { fetchFn: stub(200, '{}') }), /advisory/);
  await assert.rejects(() => fetchAdvisory(KEV_ID, { fetchFn: stub(200, advisoryBody({ ghsa_id: 'GHSA-fc5q-39xc-vjpf' })) }), /advisory/); // another advisory's answer
  await assert.rejects(() => fetchAdvisory(KEV_ID, { fetchFn: stub(200, JSON.stringify({ ghsa_id: KEV_ID })) }), /cve_id/);
  await assert.rejects(() => fetchAdvisory(KEV_ID, { fetchFn: async () => { throw new Error('network down'); } }), /network down/);
});

test('fetchKevCatalog reads the catalog file of cisagov/kev-data as raw text, with a timeout', async () => {
  const calls = [];
  const text = await fetchKevCatalog({ fetchFn: stub(200, catalog(RELEASED), calls), token: 'TOKEN-VALUE' });
  assert.equal(text, catalog(RELEASED));
  assert.equal(calls[0].url, 'https://api.github.com/repos/cisagov/kev-data/contents/known_exploited_vulnerabilities.json');
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github.raw+json');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer TOKEN-VALUE');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

// ---- AC3: an accepted advisory that is withdrawn is reported --------------------------------------------------------------

test('an exception whose advisory is withdrawn is reported, and one that is not withdrawn is not', () => {
  const withdrawn = { ghsa_id: 'GHSA-fc5q-39xc-vjpf', withdrawn_at: '2026-11-18T15:38:56Z' };
  const problems = withdrawnProblems([EXCEPTION], () => withdrawn);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /GHSA-fc5q-39xc-vjpf: withdrawn on 2026-11-18: remove the entry/);
  assert.deepEqual(withdrawnProblems([EXCEPTION], () => ({ ghsa_id: 'GHSA-fc5q-39xc-vjpf', withdrawn_at: null })), []);
  assert.deepEqual(withdrawnProblems([], () => { throw new Error('not asked'); }), []);
  assert.throws(() => withdrawnProblems([EXCEPTION], () => { throw new Error('GitHub answered 403'); }), /403/);
});

// ---- AC4: an accepted advisory is revisited when the importers of its package change -------------------------------------------

const decoy = (files) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'audit-gate-decoy-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
};

test('importersOf finds a static, a dynamic and a require import of a package and of its subpath', () => {
  const root = decoy({
    'src/a.ts': "import picomatch from 'picomatch';\n",
    'src/b.tsx': 'import { parse } from "picomatch/lib/parse";\n',
    'scripts/c.mjs': "const m = await import('picomatch');\n",
    'scripts/deep/d.cjs': "const p = require('picomatch');\n",
    'src/e.mts': "export { x } from 'picomatch';\n",
    'src/f.js': "import 'picomatch';\n",
    'src/g.ts': "import type { Options } from 'picomatch';\n",
    'src/h.jsx': "const q = require(\n  'picomatch/posix'\n);\n",
    'src/node_modules/picomatch/index.js': "module.exports = require('picomatch');\n", // a vendored copy
    'node_modules/picomatch/index.js': "require('picomatch');\n",
    'src/look-alike.ts': "import x from 'picomatch-x';\nimport y from 'my-picomatch';\nimport z from 'picomatch2/lib';\n",
    'src/not-code.txt': "import 'picomatch';\n",
    'docs/outside.ts': "import 'picomatch';\n", // only src and scripts are read
  });
  try {
    assert.deepEqual(importersOf(root, 'picomatch'), ['scripts/c.mjs', 'scripts/deep/d.cjs', 'src/a.ts', 'src/b.tsx', 'src/e.mts', 'src/f.js', 'src/g.ts', 'src/h.jsx']);
    assert.deepEqual(importersOf(root, 'picomatch-x'), ['src/look-alike.ts']);
    assert.deepEqual(importersOf(root, 'left-pad'), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('importersOf names a scoped package and never builds a pattern from the name', () => {
  const root = decoy({ 'src/a.ts': "import x from '@scope/pkg/sub';\nimport y from 'a.b';\n", 'scripts/keep.txt': '' });
  try {
    assert.deepEqual(importersOf(root, '@scope/pkg'), ['src/a.ts']);
    assert.deepEqual(importersOf(root, '@scope/pk'), []); // a name that only starts the same
    assert.deepEqual(importersOf(root, 'a.b'), ['src/a.ts']);
    assert.deepEqual(importersOf(root, 'a(b'), []); // a name with pattern characters is only a string
    assert.deepEqual(importersOf(root, '.*'), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Task 1197 Revision 1 R1-1 (F1): a tree the scan could not read is not a tree with no importer
test('importersOf throws on a tree it cannot read: no folders, no src, no scripts, a file where a folder belongs', () => {
  const unreadable = [
    ['neither src nor scripts', {}],
    ['no src', { 'scripts/a.mjs': "import 'picomatch';\n" }],
    ['no scripts', { 'src/a.ts': "import 'picomatch';\n" }],
    ['src is a file', { src: 'not a folder', 'scripts/a.mjs': '' }],
  ];
  for (const [label, files] of unreadable) {
    const root = decoy(files);
    try {
      assert.throws(() => importersOf(root, 'picomatch'), (err) => err.code === 'ENOENT' || err.code === 'ENOTDIR', label);
      // the reproduction of F1: an entry that says "no file imports it" must not pass over an unread tree
      assert.throws(() => importerProblems([{ ...EXCEPTION, importers: [] }], (name) => importersOf(root, name)), (err) => err.code === 'ENOENT' || err.code === 'ENOTDIR', label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  // both folders present and empty of code: a real answer, no importer
  const empty = decoy({ 'src/keep.txt': '', 'scripts/keep.txt': '' });
  try {
    assert.deepEqual(importersOf(empty, 'picomatch'), []);
    assert.deepEqual(importerProblems([{ ...EXCEPTION, importers: [] }], (name) => importersOf(empty, name)), []);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test('an exception whose importers differ from the files that import its package now is reported', () => {
  const entry = { ...EXCEPTION, importers: ['scripts/c.mjs', 'src/a.ts'] };
  assert.deepEqual(importerProblems([entry], () => ['scripts/c.mjs', 'src/a.ts']), []);
  assert.deepEqual(importerProblems([{ ...EXCEPTION, importers: [] }], () => []), []);
  const added = importerProblems([entry], () => ['scripts/c.mjs', 'src/a.ts', 'src/new.ts']);
  assert.equal(added.length, 1);
  assert.match(added[0], /the files that import picomatch changed: revisit the reachability analysis/);
  assert.equal(importerProblems([entry], () => ['src/a.ts']).length, 1); // one importer gone
  assert.equal(importerProblems([{ ...EXCEPTION, importers: [] }], () => ['src/new.ts']).length, 1); // "no product file imports it" no longer holds
  assert.equal(importerProblems([entry], () => ['src/a.ts', 'src/z.ts']).length, 1); // one gone, one new: same count, other files
});

// ---- AC5: npm starts without the GitHub token -----------------------------------------------------------------------------------

test('npmEnv removes GITHUB_TOKEN and GH_TOKEN and keeps the rest', () => {
  const source = { GITHUB_TOKEN: 'a', GH_TOKEN: 'b', github_token: 'c', PATH: '/bin', HOME: '/home/x', NODE_ENV: 'test', GITHUB_ACTIONS: 'true' };
  const env = npmEnv(source);
  assert.deepEqual(Object.keys(env).sort(), ['GITHUB_ACTIONS', 'HOME', 'NODE_ENV', 'PATH']);
  assert.equal(env.PATH, '/bin');
  assert.equal(source.GITHUB_TOKEN, 'a'); // the caller's environment is not changed
  assert.deepEqual(npmEnv({}), {});
});

// ---- Revision 1 R1-2 (F2): the running gate applies the new checks and starts npm without the token ------------------------------
// runGate gets a stubbed spawn (npm) and fetchFn (api.github.com): no network, no npm, no run of the entry point.

const SECRET = 'SECRET-TOKEN-VALUE-0123';
const SECRET_GH = 'SECRET-GH-TOKEN-VALUE-4567';
const PICO_ID = 'GHSA-fc5q-39xc-vjpf';
const GATE_NOW = Date.parse(RELEASED) + DAY;
const PICO_EXCEPTION = { ...EXCEPTION, importers: ['src/a.ts'], expires: '2026-12-17' };
// Task 1119: the maintainers' own advisories. The id of a next.js advisory GitHub's database did not hold 13 days after it was published.
const OWN_ID = 'GHSA-4f2j-f7g9-g3gf';
const REPOS_URL = 'https://api.github.com/repos';
const LIST_QUERY = 'security-advisories?state=published&per_page=100';
const PICO_REPO_URL = `${REPOS_URL}/micromatch/picomatch/${LIST_QUERY}`;

const gate = (over = {}) => {
  const out = [];
  const err = [];
  const spawnCalls = [];
  const fetchCalls = [];
  const advisories = { [PICO_ID]: { cve_id: null, withdrawn_at: null }, [KEV_ID]: { cve_id: KEV_CVE, withdrawn_at: null }, [OWN_ID]: { cve_id: null, withdrawn_at: null }, ...over.advisories };
  const spawn = (cmd, args, options) => {
    spawnCalls.push({ cmd, args, options });
    if (args[0] === 'audit') return { status: 1, stdout: over.auditOut ?? JSON.stringify(over.report ?? report(PICO)), stderr: '' };
    return { status: 0, stdout: '4.0.7\n', stderr: '' };
  };
  const fetchFn = async (url, init) => {
    fetchCalls.push({ url, init });
    if (url === KEV_URL) return { status: over.kevStatus ?? 200, text: async () => over.kevText ?? catalog(RELEASED) };
    // a repository's own advisory list: empty unless the test says otherwise (`repo(url)` answers { status, body, headers })
    if (url.includes('/security-advisories')) {
      const { status = 200, body = '[]', headers = {} } = over.repo?.(url) ?? {};
      return { status, headers: new Headers(headers), text: async () => body };
    }
    // the global database's list of one id, asked after a 403 (`listed(url)` answers { status, body }): unless the test says otherwise it answers as the single advisory does
    if (url.includes('/advisories?ghsa_id=') && over.listed) {
      const { status = 200, body = '[]' } = over.listed(url);
      return { status, text: async () => body };
    }
    const id = url.split('/').pop();
    if (over.forbidden?.includes(id)) return { status: 403, text: async () => over.forbiddenBody ?? '{}' };
    if (over.notInDatabase?.includes(id)) return { status: 404, text: async () => '{}' };
    if (over.advisoryStatus) return { status: over.advisoryStatus, text: async () => '{}' };
    return { status: 200, text: async () => JSON.stringify({ ghsa_id: id, ...advisories[id] }) };
  };
  const options = {
    argv: ['--level', 'high'], file: { exceptions: [PICO_EXCEPTION] }, root: over.root, env: { PATH: '/bin', GITHUB_TOKEN: SECRET, GH_TOKEN: SECRET_GH },
    spawn, fetchFn, now: GATE_NOW, log: (line) => out.push(line), error: (line) => err.push(line), ...over.options,
  };
  return { options, out, err, spawnCalls, fetchCalls, run: () => runGate(options) };
};
// The tree the gate reads the maintainers' advisories from: the direct dependencies, their manifests and the lockfile.
const manifest = (name, repository) => ({ [`node_modules/${name}/package.json`]: JSON.stringify({ name, repository }) });
const lockfile = (packages) => ({ 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...packages } }) });
const DEPENDENCIES = {
  'package.json': JSON.stringify({ dependencies: { picomatch: '4.0.7' } }),
  ...manifest('picomatch', 'https://github.com/micromatch/picomatch'),
  ...lockfile({ 'node_modules/picomatch': { version: '4.0.7' } }),
};
const withTree = async (files, fn) => {
  const root = decoy({ ...DEPENDENCIES, 'scripts/keep.txt': '', 'src/keep.txt': '', ...files });
  try { return await fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
};
const A_ONLY = { 'src/a.ts': "import m from 'picomatch';\n" };

test('runGate accepts an exception whose advisory is not withdrawn and whose importers match: exit 0', () => withTree(A_ONLY, async (root) => {
  const g = gate({ root });
  assert.equal(await g.run(), 0);
  assert.deepEqual(g.err, []);
  assert.match(g.out.join('\n'), /accepted by O972-3: GHSA-fc5q-39xc-vjpf picomatch <=4\.0\.7 \(high\)/);
  assert.match(g.out[0], /^KEV catalog 2026\.12\.11 released 2026-11-16T15:05:13\.000Z: 2 entries$/);
  assert.match(g.out.at(-1), /0 blocking, 1 accepted by an owner decision/);
  // one request per advisory id (the report's and the exception's are one), one for the catalog, one per repository
  assert.deepEqual(g.fetchCalls.map((c) => c.url), [KEV_URL, PICO_REPO_URL, `https://api.github.com/advisories/${PICO_ID}`]);
}));

test('runGate reports an accepted advisory that is withdrawn: exit 1, "withdrawn on"', () => withTree(A_ONLY, async (root) => {
  const g = gate({ root, advisories: { [PICO_ID]: { cve_id: null, withdrawn_at: '2026-11-18T15:38:56Z' } } });
  assert.equal(await g.run(), 1);
  assert.match(g.err.join('\n'), /GHSA-fc5q-39xc-vjpf: withdrawn on 2026-11-18: remove the entry/);
}));

test('runGate reports an accepted advisory whose package has another importer: exit 1, "revisit the reachability analysis"', () => withTree({ ...A_ONLY, 'scripts/b.mjs': "import 'picomatch/posix';\n" }, async (root) => {
  const g = gate({ root });
  assert.equal(await g.run(), 1);
  assert.match(g.err.join('\n'), /the files that import picomatch changed: revisit the reachability analysis/);
}));

test('runGate blocks a KEV advisory rated moderate at --level high: exit 1, "BLOCKING"', () => withTree({}, async (root) => {
  const g = gate({ root, report: report(KEV_MODERATE), options: { file: { exceptions: [] } } });
  assert.equal(await g.run(), 1);
  assert.match(g.out.join('\n'), /BLOCKING: GHSA-fv66-9v8q-g76r react-server-dom-webpack <19\.0\.1 \(moderate\) — listed in the CISA Known Exploited Vulnerabilities catalog \(CVE-2025-55182\)/);
  // the same moderate advisory with a CVE that is not in the catalog passes at the level
  const other = gate({ root, report: report(KEV_MODERATE), options: { file: { exceptions: [] } }, advisories: { [KEV_ID]: { cve_id: 'CVE-2020-0001', withdrawn_at: null } } });
  assert.equal(await other.run(), 0);
}));

test('runGate exits 2 on a stale catalog, a 403 on the catalog, a 403 on an advisory and an npm answer that is not JSON', () => withTree(A_ONLY, async (root) => {
  const cases = [
    ['a stale catalog', { options: { now: Date.parse(RELEASED) + 15 * DAY } }, /older than 14 days/],
    ['a 403 on the catalog', { kevStatus: 403 }, /GitHub answered 403/],
    ['a 403 on an advisory', { advisoryStatus: 403 }, /GitHub answered 403/],
    ['an empty catalog', { kevText: '{"vulnerabilities":[]}' }, /entries/],
    ['a catalog answered with no text', { kevText: '' }, /not JSON/],
    ['npm answering no JSON', { auditOut: '<html>not json</html>' }, /npm audit gave no JSON/],
    ['npm answering nothing', { auditOut: '' }, /npm audit gave no JSON/],
    ['an unknown argument', { options: { argv: ['--level', 'high', '--force'] } }, /unknown argument/],
  ];
  for (const [label, over, message] of cases) {
    const g = gate({ root, ...over, options: { ...over.options } });
    assert.equal(await g.run(), 2, label);
    assert.match(g.err.join('\n'), message, label);
    assert.ok(!g.out.some((line) => /accepted by|0 blocking/.test(line)), `${label}: no verdict was printed`);
  }
}));

test('runGate starts npm audit and npm view without GITHUB_TOKEN and GH_TOKEN, sends the token only as a header, and never logs it', () => withTree(A_ONLY, async (root) => {
  const seen = [];
  for (const over of [{}, { kevStatus: 403 }, { advisoryStatus: 403 }, { advisories: { [PICO_ID]: { cve_id: null, withdrawn_at: '2026-11-18T15:38:56Z' } } }, { options: { argv: ['--level', 'high', '--omit-dev'] } }]) {
    const g = gate({ root, ...over, options: { ...over.options } });
    await g.run();
    seen.push(g);
    for (const call of g.spawnCalls) {
      assert.deepEqual(Object.keys(call.options.env).sort(), ['PATH'], 'npm gets the environment without both tokens, and the rest');
      assert.equal(call.options.cwd, root);
    }
    for (const line of [...g.out, ...g.err]) {
      assert.ok(!line.includes(SECRET) && !line.includes(SECRET_GH), `a log line holds a token: ${line}`);
    }
    for (const call of g.fetchCalls) assert.ok(!call.url.includes(SECRET));
  }
  const ok = seen[0];
  assert.deepEqual(ok.spawnCalls.map((c) => c.args[0]).sort(), ['audit', 'view']); // both npm calls were made and both were checked
  assert.deepEqual(ok.spawnCalls.find((c) => c.args[0] === 'audit').args, ['audit', '--json']);
  assert.deepEqual(seen[4].spawnCalls.find((c) => c.args[0] === 'audit').args, ['audit', '--json', '--omit=dev']);
  assert.ok(ok.fetchCalls.every((c) => c.init.headers.Authorization === `Bearer ${SECRET}`), 'the token is in the header of every request');
  assert.equal(ok.options.env.GITHUB_TOKEN, SECRET); // the caller's environment is not changed
}));

// Task 1197 Revision 2 R2-1 (F3): npm stops reporting a withdrawn advisory, so the report holds none; the exit code 1 must then come
// from the problems of the exceptions (withdrawn, importers changed, a bad entry), not from a blocking advisory.
test('runGate exits 1 on a problem of an exception when the report holds no advisory, and 0 on a sound entry', () => withTree(A_ONLY, async (root) => {
  const empty = report();
  const cases = [
    ['a withdrawn advisory', { advisories: { [PICO_ID]: { cve_id: null, withdrawn_at: '2026-11-18T15:38:56Z' } } }, /GHSA-fc5q-39xc-vjpf: withdrawn on 2026-11-18: remove the entry/],
    ['changed importers', { options: { file: { exceptions: [{ ...PICO_EXCEPTION, importers: ['src/a.ts', 'src/gone.ts'] }] } } }, /the files that import picomatch changed: revisit the reachability analysis/],
    ['a bad entry', { options: { file: { exceptions: [{ ...PICO_EXCEPTION, decision: 'Opus' }] } } }, /is not an owner decision/],
  ];
  for (const [label, over, message] of cases) {
    const g = gate({ root, report: empty, ...over, options: { ...over.options } });
    assert.equal(await g.run(), 1, label);
    assert.match(g.err.join('\n'), message, label);
    assert.ok(!g.out.some((line) => line.startsWith('BLOCKING')), `${label}: the exit code comes from the problems, not from a blocking advisory`);
  }
  const sound = gate({ root, report: empty });
  assert.equal(await sound.run(), 0);
  assert.deepEqual(sound.err, []);
  assert.match(sound.out.at(-1), /0 blocking, 0 accepted by an owner decision/);
  assert.deepEqual(sound.fetchCalls.filter((c) => c.url === `https://api.github.com/advisories/${PICO_ID}`).length, 1); // the entry's advisory is read once
}));

// ---- Task 1119: the advisories a maintainer published and GitHub's database does not hold yet --------------------------------
// Vulnerable Dependency Management: "Uses several reliable input sources in order to handle both vulnerability disclosure ways."

const own = (over = {}, vulnerable = {}) => ({
  ghsa_id: OWN_ID, cve_id: null, severity: 'high', withdrawn_at: null,
  vulnerabilities: [{ package: { ecosystem: 'npm', name: 'picomatch' }, vulnerable_version_range: '<= 4.0.7', ...vulnerable }],
  ...over,
});
const listOf = (...list) => () => ({ body: JSON.stringify(list) });
const ranged = (range) => own({}, { vulnerable_version_range: range });
const named = (name, range) => own({}, { package: { ecosystem: 'npm', name }, vulnerable_version_range: range });
/** A gate whose npm audit reports nothing and whose one repository publishes `advisory`, unknown to the global database. */
const ownGate = (root, advisory, { options, ...over } = {}) => gate({ root, report: report(), repo: listOf(advisory), notInDatabase: [OWN_ID], ...over, options: { file: { exceptions: [] }, ...options } });
const blocked = (g) => g.out.filter((line) => line.startsWith('BLOCKING'));

test('[AC3] an advisory only its maintainer has published blocks; one the global database holds is left to npm audit', () => withTree({}, async (root) => {
  const g = ownGate(root, own());
  assert.equal(await g.run(), 1);
  assert.deepEqual(blocked(g), [`BLOCKING: ${OWN_ID} picomatch <= 4.0.7 (high) — no owner decision accepts it`]);
  assert.deepEqual(g.fetchCalls.map((c) => c.url), [KEV_URL, PICO_REPO_URL, `https://api.github.com/advisories/${OWN_ID}`]);
  assert.match(g.out.join('\n'), /maintainers' advisories: 1 repositories read/);
  const reviewed = ownGate(root, own(), { notInDatabase: [] });
  assert.equal(await reviewed.run(), 0, 'the global database answers 200');
  assert.deepEqual(blocked(reviewed), []);
}));

test('[AC3] only an installed npm package in the range counts, a transitive one and an alias included', () => withTree(lockfile({
  'node_modules/picomatch': { version: '4.0.7' },
  'node_modules/a/node_modules/braces': { version: '3.0.2' },
  'node_modules/renamed': { name: 'left-pad', version: '1.3.0' },
}), async (root) => {
  const cases = [
    ['the version outside the range', ranged('< 4.0.7'), 0],
    ['the second range of two', own({ vulnerabilities: [...ranged('>= 5.0.0, < 5.0.1').vulnerabilities, ...ranged('>= 4.0.0, <= 4.0.7').vulnerabilities] }), 1],
    ['another ecosystem', own({}, { package: { ecosystem: 'pip', name: 'picomatch' } }), 0],
    ['a package the lockfile does not hold', named('is-glob', '< 9.0.0'), 0],
    ['a transitive package', named('braces', '< 3.0.3'), 1],
    ['an alias by its name', named('left-pad', '<= 1.3.0'), 1],
    ['the name of an alias folder', named('renamed', '<= 1.3.0'), 0],
    ['no vulnerability listed', own({ vulnerabilities: null }), 0],
  ];
  for (const [label, advisory, code] of cases) {
    const g = ownGate(root, advisory);
    assert.equal(await g.run(), code, label);
    assert.equal(blocked(g).length, code, label);
  }
}));

test('[AC3] the level, the KEV catalog and a severity GitHub does not give act as on any advisory', () => withTree({}, async (root) => {
  const medium = own({ severity: 'medium' });
  assert.equal(await ownGate(root, medium).run(), 0, 'medium below --level high');
  assert.equal(await ownGate(root, medium, { options: { argv: ['--level', 'moderate'] } }).run(), 1, 'medium is moderate');
  const exploited = ownGate(root, own({ severity: 'medium', cve_id: KEV_CVE }));
  assert.equal(await exploited.run(), 1);
  assert.match(blocked(exploited)[0], /\(moderate\) — listed in the CISA Known Exploited Vulnerabilities catalog \(CVE-2025-55182\)/);
  assert.equal(await ownGate(root, own({ severity: null }), { options: { argv: ['--level', 'critical'] } }).run(), 1, 'no severity is critical');
  const withdrawn = own({ withdrawn_at: '2026-11-18T15:38:56Z' });
  assert.equal(await ownGate(root, withdrawn).run(), 0, 'withdrawn by its maintainer');
}));

test('[AC3] an entry of audit-exceptions.json accepts it, stops when the range changes and is read from the repository', () => withTree(A_ONLY, async (root) => {
  const entry = { ...PICO_EXCEPTION, advisory: OWN_ID, range: '<= 4.0.7', decision: 'O1119-9' };
  const options = { file: { exceptions: [entry] } };
  const accepted = ownGate(root, own(), { options });
  assert.equal(await accepted.run(), 0);
  assert.match(accepted.out.join('\n'), /accepted by O1119-9: GHSA-4f2j-f7g9-g3gf picomatch <= 4\.0\.7 \(high\)/);
  const moved = ownGate(root, ranged('<= 4.0.8'), { options });
  assert.equal(await moved.run(), 1);
  assert.match(blocked(moved)[0], /the advisory range is now "<= 4\.0\.8", O1119-9 accepted "<= 4\.0\.7"/);
  // the installed version left the range: the entry's advisory is still read from the repository, not refused as a 404
  assert.equal(await ownGate(root, ranged('< 4.0.0'), { options }).run(), 0);
  const gone = ownGate(root, own({ withdrawn_at: '2026-11-18T15:38:56Z' }), { options });
  assert.equal(await gone.run(), 1);
  assert.match(gone.err.join('\n'), /GHSA-4f2j-f7g9-g3gf: withdrawn on 2026-11-18: remove the entry/);
}));

test('[AC3] --omit-dev asks no repository', () => withTree({}, async (root) => {
  const g = ownGate(root, own(), { options: { argv: ['--level', 'high', '--omit-dev'] } });
  assert.equal(await g.run(), 0);
  assert.deepEqual(g.fetchCalls.map((c) => c.url), [KEV_URL]);
}));

// Revision 1 (Review 1 F1, F2): a run that read no repository cannot answer for an accepted advisory only its maintainer
// has published, so it leaves the entry to the run that does; every other 404 still fails closed.
const OWN_ENTRY = { ...PICO_EXCEPTION, advisory: OWN_ID, range: '<= 4.0.7', decision: 'O1119-9' };
const OWN_FILE = { exceptions: [OWN_ENTRY] };
const OMIT_DEV = ['--level', 'high', '--omit-dev'];
const LEFT = `audit-gate: ${OWN_ID} is not in the global database and this run read no repository: its acceptance is left to the run that does`;
const leftToTheOtherRun = async (g) => {
  assert.equal(await g.run(), 0);
  assert.deepEqual(g.err, []);
  assert.deepEqual(g.out.filter((line) => line.includes(OWN_ID)), [LEFT]);
  assert.deepEqual(g.fetchCalls.map((c) => c.url), [KEV_URL, `https://api.github.com/advisories/${OWN_ID}`], 'no repository is asked');
};
const refused = async (g) => {
  assert.equal(await g.run(), 2);
  assert.match(g.err.join('\n'), /GitHub answered 404 for https:\/\/api\.github\.com\/advisories\/GHSA-4f2j-f7g9-g3gf/);
  assert.ok(!g.out.includes(LEFT));
};

test('[AC3] --omit-dev leaves an accepted advisory the global database does not hold to the run that reads the repositories', () => withTree(A_ONLY, (root) =>
  leftToTheOtherRun(ownGate(root, own(), { options: { file: OWN_FILE, argv: OMIT_DEV } }))));

test('[AC3] a full run without a token leaves it too', () => withTree(A_ONLY, (root) =>
  leftToTheOtherRun(ownGate(root, own(), { options: { file: OWN_FILE, env: { PATH: '/bin' } } }))));

test('[AC3] a run that read the repositories refuses an accepted id none of them published', () => withTree(A_ONLY, (root) =>
  refused(ownGate(root, own(), { repo: listOf(), options: { file: OWN_FILE } }))));

test('[AC3] --omit-dev refuses an id npm audit reported and the global database does not hold', () => withTree(A_ONLY, (root) =>
  refused(ownGate(root, own(), { report: report(advisory(OWN_ID, 'picomatch', 'high', '<=4.0.7')), options: { file: OWN_FILE, argv: OMIT_DEV } }))));

test('[AC3] --omit-dev still checks the importers of an entry it leaves', () => withTree(A_ONLY, async (root) => {
  const file = { exceptions: [{ ...OWN_ENTRY, importers: ['src/a.ts', 'src/gone.ts'] }] };
  const g = ownGate(root, own(), { options: { file, argv: OMIT_DEV } });
  assert.equal(await g.run(), 1);
  assert.match(g.err.join('\n'), /the files that import picomatch changed: revisit the reachability analysis/);
}));

test('[AC3] an installed pre-release in the range counts', () => withTree(lockfile({ 'node_modules/picomatch': { version: '4.0.7-rc.1' } }), async (root) => {
  const g = ownGate(root, ranged('< 4.0.7'));
  assert.equal(await g.run(), 1);
  assert.deepEqual(blocked(g), [`BLOCKING: ${OWN_ID} picomatch < 4.0.7 (high) — no owner decision accepts it`]);
}));

/** No program gets a token, no line holds one, and no request leaves api.github.com. */
const keptInside = (g, label) => {
  for (const call of g.spawnCalls) assert.deepEqual(Object.keys(call.options.env).filter((k) => /TOKEN/.test(k)), [], label);
  for (const line of [...g.out, ...g.err]) assert.ok(!line.includes(SECRET) && !line.includes(SECRET_GH), `${label}: a line holds a token`);
  for (const call of g.fetchCalls) assert.ok(call.url.startsWith('https://api.github.com/'), `${label}: ${call.url}`);
};

test('[AC4] a repository the gate could not read is never one with nothing to report: exit 2', () => withTree({}, async (root) => {
  const elsewhere = 'https://api.github.com.example.org/repositories/1/security-advisories';
  const cases = [
    ['403 for one repository', { repo: () => ({ status: 403 }) }, /GitHub answered 403/],
    ['404 for one repository', { repo: () => ({ status: 404 }) }, /GitHub answered 404/],
    ['an answer that is no list', { repo: () => ({ body: '{"message":"Not Found"}' }) }, /is no list/],
    ['an answer that is not JSON', { repo: () => ({ body: '<html>' }) }, /is no list/],
    ['a redirect to another host', { repo: () => ({ status: 301, headers: { location: elsewhere } }) }, /outside https:\/\/api\.github\.com\//],
    ['a redirect with no address', { repo: () => ({ status: 301 }) }, /GitHub answered 301/],
    ['a second redirect', { repo: () => ({ status: 301, headers: { location: PICO_REPO_URL } }) }, /GitHub answered 301/],
    ['a next page on another host', { repo: () => ({ headers: { link: `<${elsewhere}>; rel="next"` } }) }, /outside https:\/\/api\.github\.com\//],
    ['another status of the global database', { repo: listOf(own()), notInDatabase: [], advisoryStatus: 500 }, /GitHub answered 500/],
    ['an advisory without a GHSA id', { repo: listOf(own({ ghsa_id: '../x' })) }, /not a GHSA advisory id/],
  ];
  for (const [label, over, message] of cases) {
    const g = gate({ root, report: report(), notInDatabase: [OWN_ID], ...over, options: { file: { exceptions: [] } } });
    assert.equal(await g.run(), 2, label);
    assert.match(g.err.join('\n'), message, label);
    assert.ok(!g.out.some((line) => /0 blocking/.test(line)), `${label}: no verdict was printed`);
    keptInside(g, label);
  }
}));

test('[AC4] a missing manifest, no repository at all and an unreadable package.json or lockfile: exit 2', async () => {
  const cases = [
    ['a missing manifest', { 'package.json': JSON.stringify({ dependencies: { picomatch: '4.0.7' }, devDependencies: { gone: '1.0.0' } }) }, /gone/],
    ['no repository at all', manifest('picomatch', undefined), /no direct dependency names a GitHub repository/],
    ['no direct dependency', { 'package.json': '{}' }, /no direct dependency names a GitHub repository/],
    ['package.json that is not JSON', { 'package.json': '' }, /JSON/],
    ['a lockfile with no packages', { 'package-lock.json': '{}' }, /holds no packages/],
  ];
  for (const [label, files, message] of cases) {
    await withTree(files, async (root) => {
      const g = ownGate(root, own());
      assert.equal(await g.run(), 2, label);
      assert.match(g.err.join('\n'), message, label);
    });
  }
});

test('[AC4] a renamed repository and a second page are read', () => withTree({}, async (root) => {
  const moved = 'https://api.github.com/repositories/10270250/security-advisories?state=published&per_page=100';
  const second = `${moved}&after=Y3Vyc29y`;
  const answers = {
    [PICO_REPO_URL]: { status: 301, headers: { location: moved } },
    [moved]: { body: '[]', headers: { link: `<${second}>; rel="next", <${moved}>; rel="first"` } },
    [second]: { body: JSON.stringify([own()]) },
  };
  const g = ownGate(root, own(), { repo: (url) => answers[url] });
  assert.equal(await g.run(), 1);
  assert.equal(blocked(g).length, 1);
  assert.deepEqual(g.fetchCalls.map((c) => c.url), [KEV_URL, PICO_REPO_URL, moved, second, `https://api.github.com/advisories/${OWN_ID}`]);
  assert.ok(g.fetchCalls.every((c) => c.init.headers.Authorization === `Bearer ${SECRET}`), 'the token stays in the header');
  assert.ok(g.fetchCalls.slice(1, 4).every((c) => c.init.redirect === 'manual' && c.init.signal instanceof AbortSignal), 'no redirect is followed unseen');
  keptInside(g, 'renamed');
}));

test('[AC4] a range that cannot be read is pending, never passed, and it cannot start a log line of its own', () => withTree({}, async (root) => {
  const ranges = ['1.0.0, 1.0.1', '>15.0.4 and <15.2.0', '>= 16.0.0 < 16.3.?', '< 2.0.0, >= 3.0.0', '', null, '1.0.0', '<1.0.0\n::error::forged\r'];
  for (const range of ranges) {
    const g = ownGate(root, ranged(range));
    assert.equal(await g.run(), 1, JSON.stringify(range));
    assert.equal(blocked(g).length, 1, JSON.stringify(range));
    assert.ok(g.out.every((line) => !/[\r\n]/.test(line)), `${JSON.stringify(range)}: a line was split`);
  }
}));

test('[AC4] the repository address is read by one expression; any other is named as not covered', () => {
  const read = {
    'r-git-https': 'git+https://github.com/o/a.git',
    'r-ssh': 'git@github.com:o/b.git',
    'r-github': 'github:o/c',
    'r-short': 'o/d.js',
    'r-git': 'git://github.com/o/e.git',
    'r-object': { type: 'git', url: 'https://github.com/o/f/', directory: 'packages/x' },
    '@scope/r-same': { url: 'https://github.com/O/A' },
  };
  const skipped = {
    'x-gitlab': 'git+https://gitlab.com/o/g.git',
    'x-host': 'https://github.com.example.org/o/h',
    'x-dots': 'o/..',
    'x-path': 'https://github.com/o/i/../../orgs/j',
    'x-query': 'https://github.com/o/k?x=1',
    'x-none': undefined,
  };
  const all = { ...read, ...skipped };
  const files = { 'package.json': JSON.stringify({ dependencies: Object.fromEntries(Object.keys(all).map((n) => [n, '1'])) }) };
  for (const [name, repository] of Object.entries(all)) Object.assign(files, manifest(name, repository));
  return withTree(files, async (root) => {
    const g = gate({ root, report: report(), options: { file: { exceptions: [] } } });
    assert.equal(await g.run(), 0);
    const asked = g.fetchCalls.map((c) => c.url).filter((url) => url.includes('/security-advisories'));
    assert.deepEqual(asked.sort(), ['a', 'b', 'c', 'd.js', 'e', 'f'].map((repo) => `${REPOS_URL}/o/${repo}/${LIST_QUERY}`));
    assert.match(g.out.join('\n'), /not covered \(no github\.com repository\): x-gitlab, x-host, x-dots, x-path, x-query, x-none/);
  });
});

test('[AC4] without a token the maintainers are named as not read; in GitHub Actions that is exit 2', () => withTree({}, async (root) => {
  const local = ownGate(root, own(), { options: { env: { PATH: '/bin' } } });
  assert.equal(await local.run(), 0);
  assert.match(local.out.join('\n'), /the maintainers' advisories were not read: no GITHUB_TOKEN/);
  assert.deepEqual(local.fetchCalls.map((c) => c.url), [KEV_URL]);
  const action = ownGate(root, own(), { options: { env: { PATH: '/bin', GITHUB_ACTIONS: 'true' } } });
  assert.equal(await action.run(), 2);
  assert.match(action.err.join('\n'), /the maintainers' advisories were not read: no GITHUB_TOKEN/);
}));

// Revision 3 R3-2 (CI run 53038518789): the job's token got 403 for an advisory only its maintainer had published. A 403
// can also be a limit, so it is settled by a second question, the database's list of that id, and never read as "not there".
const LIST_URL = `https://api.github.com/advisories?ghsa_id=${OWN_ID}`;
const forbiddenGate = (root, severity, over) => ownGate(root, own({ severity }), { notInDatabase: [], forbidden: [OWN_ID], listed: () => ({ body: '[]' }), ...over });

test('[AC4] a 403 for an advisory with an empty list of its id is "not held": the maintainer\'s advisory is judged', () => withTree({}, async (root) => {
  const medium = forbiddenGate(root, 'medium');
  assert.equal(await medium.run(), 0, medium.err.join('\n'));
  assert.deepEqual(medium.err, []);
  assert.deepEqual(medium.fetchCalls.map((c) => c.url), [KEV_URL, PICO_REPO_URL, `https://api.github.com/advisories/${OWN_ID}`, LIST_URL]);
  assert.equal(medium.fetchCalls.at(-1).init.headers.Authorization, `Bearer ${SECRET}`);
  keptInside(medium, 'medium');
  const high = forbiddenGate(root, 'high');
  assert.equal(await high.run(), 1);
  assert.deepEqual(blocked(high), [`BLOCKING: ${OWN_ID} picomatch <= 4.0.7 (high) — no owner decision accepts it`]);
}));

test('[AC4] a 403 whose list does not answer "empty" is exit 2, never a verdict', () => withTree({}, async (root) => {
  const cases = [
    ['the list refused too', { status: 403, body: '{}' }, /GitHub answered 403 for https:\/\/api\.github\.com\/advisories\?ghsa_id=/],
    ['a list that holds the id', { body: JSON.stringify([{ ghsa_id: OWN_ID }]) }, /GitHub answered 403/],
    ['a list with another id', { body: JSON.stringify([{ ghsa_id: PICO_ID }]) }, /GitHub answered 403/],
    ['an answer that is no list', { body: '{}' }, /GitHub answered 403/],
    ['an answer that is not JSON', { body: '<html>' }, /GitHub answered 403/],
    ['an answer with no text', { body: '' }, /GitHub answered 403/],
    ['a 404 of the list', { status: 404, body: '[]' }, /GitHub answered 404/],
  ];
  for (const [label, listed, message] of cases) {
    const g = forbiddenGate(root, 'medium', { listed: () => listed });
    assert.equal(await g.run(), 2, label);
    assert.match(g.err.join('\n'), message, label);
    assert.ok(g.fetchCalls.some((c) => c.url === LIST_URL), `${label}: the list was asked`);
    assert.ok(!g.out.some((line) => /0 blocking|BLOCKING|accepted by/.test(line)), `${label}: no verdict was printed`);
    keptInside(g, label);
  }
}));

test('[AC4] a 403 for an id npm audit reported is exit 2 at once: the list is not asked', () => withTree({}, async (root) => {
  const g = forbiddenGate(root, 'high', { report: report(advisory(OWN_ID, 'picomatch', 'high', '<=4.0.7')) });
  assert.equal(await g.run(), 2);
  assert.match(g.err.join('\n'), /GitHub answered 403 for https:\/\/api\.github\.com\/advisories\/GHSA-4f2j-f7g9-g3gf/);
  assert.ok(!g.fetchCalls.some((c) => c.url === LIST_URL));
}));

// Revision 4 R4-1 (Review 4 F4): the list answers "not held" here, so a run that asked it after another status would pass.
test('[AC4] a 401, 429 or 500 for an advisory is exit 2: only a 403 is settled by the list', () => withTree({}, async (root) => {
  for (const status of [401, 429, 500]) {
    const g = ownGate(root, own({ severity: 'medium' }), { notInDatabase: [], advisoryStatus: status, listed: () => ({ body: '[]' }) });
    assert.equal(await g.run(), 2, `${status}`);
    assert.ok(g.err.join('\n').includes(`GitHub answered ${status} for https://api.github.com/advisories/${OWN_ID}`), `${status}: ${g.err.join('\n')}`);
    assert.ok(!g.fetchCalls.some((c) => c.url === LIST_URL), `${status}: the list was asked`);
  }
}));

test('[AC4] the error carries GitHub\'s own message: one line, at most 200 characters, never the token', () => withTree({}, async (root) => {
  const url = `https://api.github.com/advisories/${OWN_ID}`;
  const said = async (body) => {
    const g = forbiddenGate(root, 'medium', { forbiddenBody: body, report: report(advisory(OWN_ID, 'picomatch', 'high', '<=4.0.7')) });
    assert.equal(await g.run(), 2);
    keptInside(g, body);
    return g.err.join('\n');
  };
  assert.equal(await said(JSON.stringify({ message: 'Resource not accessible\r\n::error::forged' })), `audit-gate: GitHub answered 403 for ${url}: Resource not accessible ::error::forged`);
  assert.equal(await said(JSON.stringify({ message: `bad token ${SECRET} here` })), `audit-gate: GitHub answered 403 for ${url}: bad token [token] here`);
  assert.equal(await said(JSON.stringify({ message: 'a'.repeat(300) })), `audit-gate: GitHub answered 403 for ${url}: ${'a'.repeat(200)}`);
  // the token is taken out before the cut, so no half of it is left at the end
  assert.equal(await said(JSON.stringify({ message: `${'a'.repeat(190)}${SECRET}` })), `audit-gate: GitHub answered 403 for ${url}: ${'a'.repeat(190)}[token]`);
  for (const body of ['{}', '<html>', '[]', 'null', JSON.stringify({ message: 7 }), JSON.stringify({ message: '' })]) {
    assert.equal(await said(body), `audit-gate: GitHub answered 403 for ${url}`, body);
  }
}));

// ---- AC6: the committed exceptions ----------------------------------------------------------------------------------------------

test('the committed exceptions: valid, each with its owner decision and importers, none open longer than 31 days past its decision', () => {
  const committed = JSON.parse(readFileSync(new URL('./audit-exceptions.json', import.meta.url), 'utf8'));
  assert.deepEqual(exceptionProblems(committed), []);
  // Task 1197 (O1197-2): O972-3 (picomatch, withdrawn on 2026-11-18) is removed, the check stays
  assert.deepEqual(committed.exceptions.map((e) => `${e.advisory} ${e.decision} ${e.expires}`), []);
  assert.ok(!JSON.stringify(committed.exceptions).includes('O972-3'));
  assert.match(committed.about, /importers/);
  assert.match(committed.about, /withdrawn/);
  for (const e of committed.exceptions) {
    assert.ok(Array.isArray(e.importers), `${e.advisory} has no importers`);
    assert.ok(Date.parse(e.expires) - Date.parse(e.decidedOn) <= 31 * 86400000, `${e.advisory} is accepted for more than 31 days`);
  }
});
