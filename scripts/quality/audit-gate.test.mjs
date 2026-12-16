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
  npmEnv, parseArgs, withdrawnProblems,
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

test('importersOf names a scoped package, never builds a pattern from the name, and survives a tree without src or scripts', () => {
  const root = decoy({ 'src/a.ts': "import x from '@scope/pkg/sub';\nimport y from 'a.b';\n" });
  try {
    assert.deepEqual(importersOf(root, '@scope/pkg'), ['src/a.ts']);
    assert.deepEqual(importersOf(root, '@scope/pk'), []); // a name that only starts the same
    assert.deepEqual(importersOf(root, 'a.b'), ['src/a.ts']);
    assert.deepEqual(importersOf(root, 'a(b'), []); // a name with pattern characters is only a string
    assert.deepEqual(importersOf(root, '.*'), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const bare = mkdtempSync(path.join(os.tmpdir(), 'audit-gate-decoy-'));
  try {
    assert.deepEqual(importersOf(bare, 'picomatch'), []);
  } finally {
    rmSync(bare, { recursive: true, force: true });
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
