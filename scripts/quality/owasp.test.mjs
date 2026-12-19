// Self-tests of the OWASP gate (scripts/quality/owasp.mjs). Each rule is proven by a planted case run through the same
// function the gate uses. The repository's own mapping stays on the owner's PC (Task 1115): its check is
// docs/security/owasp/mapping.test.mjs, which the pre-commit hook runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ROOT, REGISTRY, CONTROLS, CACHE, VERIFIED, normalise, quotesOf, quoteFound, triggered, pathsIn, surfaceChanged,
  checkMapping, checkKickoff, checkReview, readReviewRecord, REVIEWS, kickoffPlan, diffRegistry, sessionContext, OWASP_GRANDFATHERED, uncovered, checkGate, isDependencyOnly, lastVerdict, reviewLinks, refreshCache, gitBlobSha, sheetText, changedFiles, getJson,
} from './owasp.mjs';
import { spawnSync } from 'node:child_process';

const SHEET_A = '# Alpha\n\nThe server **must** validate every `request` before use, [see](x.md) always.\n';
const SHEET_B = '# Beta\n\n- Never log a raw e-mail address in any log line at all.\n';
const QA = 'The server must validate every request before use';

/** A throw-away repository with two sheets, their cache, a control file, a backlog and an optional kickoff. */
function fixture({ kickoff } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-'));
  mkdirSync(path.join(root, CACHE), { recursive: true });
  writeFileSync(path.join(root, CACHE, 'Alpha.md'), SHEET_A);
  writeFileSync(path.join(root, CACHE, 'Beta.md'), SHEET_B);
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'guard.ts'), 'export const guard = () => parseRequest()\n');
  mkdirSync(path.join(root, 'docs'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'backlog.md'), '| **900** | open |\n');
  if (kickoff) {
    mkdirSync(path.join(root, 'tasks', 'Sprints'), { recursive: true });
    writeFileSync(path.join(root, 'tasks', 'Sprints', 'Sprint_93_kickoff_prompt_Task_900_X.md'), kickoff);
  }
  return root;
}
const registry = (over = {}) => ({
  commit: 'c0ffee', fetchedOn: new Date().toISOString(),
  sheets: [{ name: 'Alpha', sha: 'a1', url: 'u/a' }, { name: 'Beta', sha: 'b1', url: 'u/b' }], ...over,
});
const controls = (over = {}) => ({
  sheets: {
    Alpha: { applies: true, triggers: { paths: ['^src/'], words: ['\\bvalidat\\w*'] }, reviewedSha: 'a1', requirements: [{ quote: QA, control: 'src/guard.ts', evidence: 'parseRequest()' }] },
    Beta: { applies: false, why: 'the project writes no log lines at all', reviewedSha: 'b1' },
    ...over,
  },
});
const ids = (f) => f.map((x) => x.id).sort();
const KICK = (owasp, review = '') => `# Task 900 — X\n\n## Goal\nValidate the \`src/a.ts\` input.\n\n## Scope\n- x\n\n## Attack surface\nUnchanged\n\n## OWASP\n${owasp}\n\n## UI\nNo visible change\n\n## Acceptance criteria\n- AC1 x — test: \`src/a.test.ts\`\n\n## Review\n${review}\n`;

test('normalise and quote matching: markdown, links, spacing before punctuation and case are ignored', () => {
  assert.equal(quoteFound(QA, SHEET_A), true);
  assert.equal(quoteFound('validate every request before use, see always', SHEET_A), true);
  assert.equal(quoteFound('The server should validate every request', SHEET_A), false);
  assert.equal(quoteFound(QA, null), null);
  assert.equal(normalise('“Quoted” — **bold** `code` ,'), '"quoted" - bold code,');
  assert.deepEqual(quotesOf('- X: "one two three four five six" and "too short"'), ['one two three four five six']);
});

test('triggers: every-task always, surface-changed only when the surface changes, paths and words otherwise', () => {
  const c = { sheets: { E: { applies: true, always: 'every-task' }, S: { applies: true, always: 'surface-changed' }, P: { applies: true, triggers: { paths: ['^src/'] } }, W: { applies: true, triggers: { words: ['\\bupload\\b'] } }, N: { applies: false } } };
  assert.deepEqual(triggered(c, { text: '', paths: [] }), ['E']);
  assert.deepEqual(triggered(c, { text: 'an Upload form', paths: ['src/x.ts'], surfaceChanged: true }), ['E', 'P', 'S', 'W']);
  assert.equal(surfaceChanged('## Attack surface\nUnchanged — more of the same\n'), false);
  assert.equal(surfaceChanged('## Attack surface\nChanged: a route\n'), true);
  assert.deepEqual(pathsIn('`src/a.ts` `https://x.example/a/b` `@scope/pkg@1.2.3` `docs/env.md:3`'), ['src/a.ts', 'docs/env.md']);
});

test('the mapping check passes a complete, current and true mapping', () => {
  const root = fixture();
  try { assert.deepEqual(checkMapping(registry(), controls(), { root }), []); } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the mapping check fails on each planted defect (O1-O8)', () => {
  const root = fixture({ kickoff: KICK('- Alpha: not applicable — planted kickoff without the handed quote') });
  const run = (reg, ctl) => ids(checkMapping(reg, ctl, { root }));
  try {
    assert.deepEqual(run(null, controls()), ['O1']);
    assert.deepEqual(run(registry({ fetchedOn: '2020-01-01T00:00:00Z' }), controls()), ['O1']);
    // an unchanged upstream read recently (sync --verify writes the marker) keeps an old registry current
    writeFileSync(path.join(root, CACHE, VERIFIED), JSON.stringify({ checkedOn: new Date().toISOString() }));
    assert.deepEqual(run(registry({ fetchedOn: '2020-01-01T00:00:00Z' }), controls()), []);
    rmSync(path.join(root, CACHE, VERIFIED));
    assert.deepEqual(run(registry(), controls({ Beta: undefined })), ['O2']);
    assert.deepEqual(run(registry(), controls({ Gamma: { applies: false, why: 'a sheet that upstream removed long ago' } })), ['O2']);
    assert.deepEqual(run(registry({ sheets: [{ name: 'Alpha', sha: 'a2', url: 'u' }, { name: 'Beta', sha: 'b1', url: 'u' }] }), controls()), ['O3']);
    assert.deepEqual(run(registry(), controls({ Beta: { applies: false, why: 'too short', reviewedSha: 'b1' } })), ['O4']);
    const base = controls().sheets.Alpha;
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, triggers: {} } })), ['O4']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [] } })), ['O5']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ ...base.requirements[0], quote: 'The server must sanitise every request before use' }] } })), ['O6']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ ...base.requirements[0], quote: 'validate every request' }] } })), ['O6']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ ...base.requirements[0], control: 'src/missing.ts' }] } })), ['O7']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ quote: QA, control: 'src/guard.ts' }] } })), ['O7']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ ...base.requirements[0], evidence: 'requireStaff()' }] } })), ['O7']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ quote: QA, task: '901' }] } })), ['O7']);
    assert.deepEqual(run(registry(), controls({ Alpha: { ...base, requirements: [{ quote: QA, task: '900' }] } })), ['O8']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Owner request 2026-11-07: every session starts held against the current reference (owasp.mjs session).
test('the session context: upstream re-read after a day, a change or a read failure reported, findings first', () => {
  const root = fixture();
  const save = (rel, v) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), JSON.stringify(v)); };
  const calls = [];
  const fake = (status, stdout = '') => (r) => { calls.push(r); return { status, stdout, stderr: '' }; };
  try {
    save(CONTROLS, controls());
    save(REGISTRY, registry());
    // read today: no network, the clean state and the commands
    let s = sessionContext({ root, sync: fake(0) });
    assert.equal(calls.length, 0);
    assert.match(s, /2 sheets mapped \(1 apply\)/);
    assert.match(s, /owasp\.mjs plan <kickoff>/);
    assert.match(s, /owasp\.mjs review <kickoff>/);
    // read two days ago: upstream is read again
    const later = Date.now() + 2 * 86_400_000;
    s = sessionContext({ root, now: later, sync: fake(0) });
    assert.equal(calls.length, 1);
    assert.match(s, /upstream read now, unchanged/);
    s = sessionContext({ root, now: later, sync: fake(1, 'changed: Alpha') });
    assert.match(s, /UPSTREAM CHANGED[^\n]*changed: Alpha/);
    s = sessionContext({ root, now: later, sync: () => ({ status: null, error: new Error('getaddrinfo ENOTFOUND'), stdout: '', stderr: '' }) });
    assert.match(s, /could not be read now \(getaddrinfo ENOTFOUND\)/);
    // a drifted mapping leads the context with its findings and the way to fix them
    save(CONTROLS, controls({ Beta: undefined }));
    s = sessionContext({ root, sync: fake(0) });
    assert.match(s.split('\n')[0], /1 finding\(s\) \(O2 1\)/);
    assert.match(s, /O2 Beta sheet not mapped/);
    // a broken file never stops the session: the context says the check could not run
    writeFileSync(path.join(root, CONTROLS), '{ broken');
    assert.match(sessionContext({ root, sync: fake(0) }), /the check could not run/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Task 1138 AC5: the session text tells the orchestrator what the TLS watch found, after the OWASP brief.
test('the session context: the TLS watch findings after the OWASP brief, a 24 h cache, a runner failure, no inventory', () => {
  const root = fixture();
  const save = (rel, v) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), JSON.stringify(v)); };
  const calls = [];
  const findings = [
    { level: 'warn', label: 'supabase', message: 'supabase (Supabase): CA WE1 has a P-256 key; 96 days to 2027-03-15' },
    { level: 'fail', label: 'www', message: 'www (Vercel): the leaf certificate is valid to Dec 12 2026: renewal failed: tell the owner today' },
  ];
  const watch = (status, out = { findings }) => (r) => { calls.push(r); return { status, stdout: JSON.stringify(out), stderr: '' }; };
  const now = Date.parse('2026-12-09T08:00:00Z');
  try {
    save(CONTROLS, controls());
    save(REGISTRY, registry());
    // no inventory: one line, the watch is not run
    let s = sessionContext({ root, now: Date.now(), sync: () => ({ status: 0 }), watch: watch(0) });
    assert.match(s.split('\n')[0], /^OWASP reference: /);
    assert.equal(calls.length, 0);
    assert.deepEqual(s.split('\n').filter((l) => /TLS watch/.test(l)), ['TLS watch: no inventory']);
    // inventory, no cache: the watch runs once and its findings follow the OWASP lines
    save('docs/security/tls-inventory.json', { hosts: [] });
    const fresh = Date.now();
    s = sessionContext({ root, now: fresh, sync: () => ({ status: 0 }), watch: watch(1) });
    assert.equal(calls.length, 1);
    const lines = s.split('\n');
    assert.match(lines[0], /^OWASP reference: /);
    const at = lines.findIndex((l) => l.startsWith('TLS watch ('));
    assert.ok(at > 0, s);
    assert.equal(lines[at], `TLS watch (${new Date(fresh).toISOString()}): 1 fail, 1 warn`);
    assert.match(lines[at + 1], /warn supabase \(Supabase\): CA WE1 has a P-256 key/);
    assert.match(lines[at + 2], /fail www \(Vercel\): .*renewal failed: tell the owner today/);
    const cache = JSON.parse(readFileSync(path.join(root, '.cache', 'tls-watch.json'), 'utf8'));
    assert.equal(cache.checkedOn, new Date(fresh).toISOString());
    assert.deepEqual(cache.findings, findings);
    // a cache younger than 24 h is not re-run
    s = sessionContext({ root, now: fresh + 23 * 3_600_000, sync: () => ({ status: 0 }), watch: watch(1) });
    assert.equal(calls.length, 1);
    assert.match(s, /TLS watch \([^)]+\): 1 fail, 1 warn/);
    // older than 24 h: run again
    sessionContext({ root, now: fresh + 25 * 3_600_000, sync: () => ({ status: 0 }), watch: watch(0, { findings: [] }) });
    assert.equal(calls.length, 2);
    // a runner failure is one line naming it and the last cache's date; the OWASP brief still leads
    s = sessionContext({ root, now: now + 30 * 86_400_000, sync: () => ({ status: 0 }), watch: () => ({ status: null, error: new Error('spawnSync node ETIMEDOUT'), stdout: '', stderr: '' }) });
    assert.match(s.split('\n')[0], /^OWASP reference: /);
    const failed = s.split('\n').filter((l) => /TLS watch/.test(l));
    assert.equal(failed.length, 1, s);
    assert.match(failed[0], /spawnSync node ETIMEDOUT/);
    assert.ok(failed[0].includes(new Date(fresh + 25 * 3_600_000).toISOString()), failed[0]);
    // output that is not the watch's JSON is a runner failure too, and nothing throws
    s = sessionContext({ root, now: now + 60 * 86_400_000, sync: () => ({ status: 0 }), watch: () => ({ status: 2, stdout: 'not json', stderr: 'usage' }) });
    assert.equal(s.split('\n').filter((l) => /TLS watch/.test(l)).length, 1);
    assert.match(s, /TLS watch: .*exit 2/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Task 1187 AC4: the CI secrets record's findings follow the TLS watch lines; a missing or broken record is one line.
test('the session context: the CI secrets findings after the TLS watch lines, a missing or broken record one line', () => {
  const root = fixture();
  const save = (rel, v) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), typeof v === 'string' ? v : JSON.stringify(v)); };
  const now = Date.parse('2027-02-20T08:00:00Z');
  const watch = () => ({ status: 0, stdout: JSON.stringify({ findings: [{ level: 'warn', message: 'supabase (Supabase): planted' }] }), stderr: '' });
  const ctx = () => sessionContext({ root, now, sync: () => ({ status: 0 }), watch }).split('\n');
  const ci = (lines) => lines.filter((l) => /CI secrets/.test(l));
  try {
    save(CONTROLS, controls());
    save(REGISTRY, registry({ fetchedOn: new Date(now).toISOString() }));
    save('docs/security/tls-inventory.json', { hosts: [] });
    save('.github/workflows/ci.yml', 'jobs:\n  a:\n    env:\n      K: ${{ secrets.SECURITY_CI_KEY }}\n      T: ${{ secrets.READ_TOKEN }}\n');
    // no record: one line, after the TLS watch lines; the OWASP brief still leads
    let lines = ctx();
    assert.match(lines[0], /^OWASP reference: /);
    assert.deepEqual(ci(lines), ['CI secrets: no record (docs/security/ci-secrets.json)']);
    assert.ok(lines.indexOf(ci(lines)[0]) > lines.findIndex((l) => /^  warn supabase/.test(l)), lines.join('\n'));
    // a record: its findings, a fail for the unrecorded secret, a warn for the rotation due within 14 days
    save('docs/security/ci-secrets.json', {
      rotateEveryDays: 90, warnDays: 14, removed: [],
      secrets: [{ name: 'READ_TOKEN', store: 'repository', kind: 'token', readBy: ['.github/workflows/ci.yml:5'], rotatedOn: '2026-12-05', rotate: 'Regenerate it, then gh secret set READ_TOKEN' }],
    });
    lines = ctx();
    assert.match(lines[0], /^OWASP reference: /);
    const head = lines.findIndex((l) => l.startsWith('CI secrets ('));
    assert.ok(head > lines.findIndex((l) => /^  warn supabase/.test(l)), lines.join('\n'));
    assert.equal(lines[head], 'CI secrets (2027-02-20): 1 fail, 1 warn, 1 recorded');
    assert.match(lines[head + 1], /^ {2}fail SECURITY_CI_KEY .*\.github\/workflows\/ci\.yml:4.*record it/);
    assert.equal(lines[head + 2], '  warn READ_TOKEN (repository): rotate READ_TOKEN by 2027-03-05: hand the owner the commands');
    // a broken record and a refused field are one line each, the refused value never in it; nothing throws
    save('docs/security/ci-secrets.json', '{ "secrets": [ "TOPSECRETVALUE');
    lines = ctx();
    assert.match(lines[0], /^OWASP reference: /);
    assert.deepEqual(ci(lines), ['CI secrets: the record could not be read (the record is not JSON).']);
    save('docs/security/ci-secrets.json', { rotateEveryDays: 90, warnDays: 14, removed: [], secrets: [{ name: 'READ_TOKEN', store: 'repository', kind: 'TOPSECRETVALUE`', readBy: [], rotatedOn: '2026-12-05', rotate: 'x' }] });
    lines = ctx();
    assert.equal(ci(lines).length, 1, lines.join('\n'));
    assert.match(ci(lines)[0], /entry 1 \(READ_TOKEN\): kind is not allowed text/);
    assert.ok(!lines.join('\n').includes('TOPSECRETVALUE'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Task 974 R5-6: the one agent hook (.claude/settings.json) is `owasp.mjs session`; Claude Code reads only
// `hookSpecificOutput.additionalContext` of a SessionStart event, so the command's output is pinned, not only its text.
test('owasp.mjs session prints the SessionStart hook output Claude Code reads', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'quality', 'owasp.mjs'), 'session'], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'SessionStart');
  assert.match(out.additionalContext, /^OWASP reference: /);
  assert.match(out.additionalContext, /owasp\.mjs plan <kickoff>[\s\S]*owasp\.mjs review <kickoff>/);
});

test('the command list at the top of owasp.mjs names every command it runs', () => {
  const source = readFileSync(path.join(ROOT, 'scripts', 'quality', 'owasp.mjs'), 'utf8');
  const header = source.slice(0, source.indexOf('\nimport '));
  const commands = [...source.matchAll(/\bcmd === '([a-z]+)'/g)].map((m) => m[1]);
  assert.ok(commands.includes('session'), 'the session command is found');
  assert.deepEqual(commands.filter((c) => !new RegExp(`^//   ${c}\\b`, 'm').test(header)), []);
});

test('a requirement handed to a task passes once its kickoff cites the quote', () => {
  const root = fixture({ kickoff: KICK(`- Alpha: "${QA}" — schema first — AC1`) });
  try {
    const ctl = controls({ Alpha: { ...controls().sheets.Alpha, requirements: [{ quote: QA, task: '900' }] } });
    assert.deepEqual(checkMapping(registry(), ctl, { root }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the kickoff check: every required sheet with a verified quote and an existing AC, or a reasoned not-applicable', () => {
  const root = fixture();
  const run = (owasp) => checkKickoff(KICK(owasp), registry(), controls(), { root }).map((f) => f.message);
  try {
    assert.deepEqual(run(`- Alpha: "${QA}" — the schema runs first — AC1`), []);
    assert.deepEqual(run('- Alpha: not applicable — the task reads no request at all'), []);
    assert.match(checkKickoff(KICK('').replace('## OWASP\n', ''), registry(), controls(), { root })[0].message, /missing section "## OWASP"/);
    assert.match(run('- Beta: not applicable — the task writes no log lines').join(), /required sheet Alpha is missing/);
    assert.match(run('- Alpha: "The server must sanitise every request before use" — x — AC1').join(), /quote not found/);
    assert.match(run(`- Alpha: "${QA}" — x — AC7`).join(), /AC7 is not an acceptance criterion/);
    assert.match(run(`- Alpha: "${QA}" — the schema runs first`).join(), /names no acceptance criterion/);
    assert.match(run('- Alpha: not applicable — no').join(), /at least five words/);
    assert.match(run('- Alpha: the server validates — AC1').join(), /no quote/);
    assert.match(run('- Alpha: not applicable — the task reads no request at all\n- Nope: not applicable — a sheet that does not exist').join(), /Nope is not a sheet/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the review check: needed once a verdict is written; a verdict per sheet; "met" carries a verified quote and evidence', () => {
  const root = fixture();
  const owasp = `- Alpha: "${QA}" — x — AC1`;
  const body = (review) => `# Task 900 — Outcome\n\n${KICK(owasp, review)}`;
  const rec = (sheets, task = '900') => ({ task, sheets });
  const run = (review, record = null, extra = []) => checkReview(body(review), registry(), controls(), extra, { root, record }).map((f) => f.message);
  const met = { verdict: 'met', quotes: [QA], evidence: '`src/a.test.ts` passes' };
  try {
    assert.deepEqual(run('Not reviewed yet.'), []);
    assert.match(run('**APPROVED**').join(), /no record docs\/security\/owasp\/reviews\/Task_900\.json/);
    assert.deepEqual(run('**APPROVED**', rec({ Alpha: met })), []);
    assert.match(run('**APPROVED**', { unreadable: true }).join(), /not valid JSON/);
    assert.match(run('**APPROVED**', rec({ Alpha: met }, '901')).join(), /record is for Task 901/);
    assert.match(run('**APPROVED**', rec({ Beta: { verdict: 'not applicable', reason: 'the diff writes no log line' } })).join(), /no verdict for Alpha/);
    assert.match(run('**APPROVED**', rec({ Alpha: { ...met, evidence: 'looked fine' } })).join(), /needs its evidence/);
    assert.match(run('**APPROVED**', rec({ Alpha: { ...met, quotes: [] } })).join(), /needs the quote/);
    assert.match(run('**APPROVED**', rec({ Alpha: { ...met, quotes: ['this sentence is not in the sheet'] } })).join(), /quote not found/);
    assert.match(run('**APPROVED**', rec({ Alpha: { verdict: 'fine' } })).join(), /verdict must be/);
    assert.match(run('**APPROVED**', rec({ Alpha: { ...met, reason: 'also a reason' } })).join(), /field "reason" does not belong/);
    assert.match(run('**APPROVED**', rec({ Alpha: { verdict: 'not applicable', reason: 'no' } })).join(), /at least five words/);
    assert.match(run('**APPROVED**', rec({ Alpha: met, Nope: met })).join(), /Nope is not a sheet/);
    assert.match(run('**NEEDS REVISION**', rec({ Alpha: { verdict: 'finding', finding: 'one' } })).join(), /names its number/);
    assert.match(run('**NEEDS REVISION**', rec({ Alpha: { verdict: 'finding', finding: 'F1' } })).join(), /F1 is not in the findings/);
    assert.deepEqual(run('**NEEDS REVISION**\n\nF1 — no schema\n', rec({ Alpha: { verdict: 'finding', finding: 'F1', note: 'no schema' } })), []);
    assert.match(run('**NEEDS REVISION**\n\nF1 — no schema\n', rec({ Alpha: { verdict: 'finding', finding: 'F1' } }), ['Beta']).join(), /no verdict for Beta \(triggered by the diff\)/);
    assert.match(run('**APPROVED**\n\n### OWASP check\n- Alpha: met', rec({ Alpha: met })).join(), /no longer belongs in the kickoff/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a review record is found by the task number of its kickoff', () => {
  const root = fixture();
  const file = 'tasks/Sprints/Sprint_93_kickoff_prompt_Task_900_X.md';
  try {
    assert.equal(readReviewRecord(file, root), null);
    assert.equal(readReviewRecord('tasks/Sprints/other.md', root), null);
    mkdirSync(path.join(root, REVIEWS), { recursive: true });
    writeFileSync(path.join(root, REVIEWS, 'Task_900.json'), '{ "task": "900", "sheets": {} }');
    assert.deepEqual(readReviewRecord(file, root), { task: '900', sheets: {} });
    writeFileSync(path.join(root, REVIEWS, 'Task_900.json'), '{ broken');
    assert.deepEqual(readReviewRecord(file, root), { unreadable: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Owner request 2026-11-07: the mechanism holds every task, the existing ones and every one created later.
test('O9: every file but documentation is covered by a sheet, so a task touching it is held to that sheet', () => {
  const root = fixture();
  try {
    const files = ['src/guard.ts', 'docs/a.md', 'tasks/Sprints/x.md', 'README.md', 'LICENSE', 'styles/new.css'];
    const f = checkMapping(registry(), controls(), { root, files });
    assert.deepEqual(f.map((x) => `${x.id} ${x.at}`), ['O9 styles/new.css']);
    assert.deepEqual(uncovered(controls(), files), ['styles/new.css']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the task gate: code lands only with an approved task whose reviews cover every sheet the diff triggers', () => {
  const root = fixture();
  const record = { task: '900', sheets: { Alpha: { verdict: 'met', quotes: [QA], evidence: '`src/guard.ts` parseRequest()' } } };
  const head = '# Task 900 — Outcome\n\n';
  const approved = head + KICK(`- Alpha: "${QA}" — schema — AC1`, 'Verdict: APPROVED');
  const file = 'tasks/Sprints/Sprint_93_kickoff_prompt_Task_900_X.md';
  const gate = (over) => ids(checkGate({ files: ['src/a.ts'], added: '', kickoffs: [], registry: registry(), controls: controls(), root, ...over }));
  try {
    assert.deepEqual(gate({ files: ['docs/a.md', 'tasks/Sprints/y.md'] }), [], 'documentation alone needs no task');
    assert.deepEqual(gate({}), ['G1'], 'code without any task');
    assert.deepEqual(gate({ kickoffs: [{ file, body: KICK(`- Alpha: "${QA}" — schema — AC1`, 'Verdict: NEEDS REVISION') }] }), ['G1'], 'a task not approved');
    assert.deepEqual(gate({ kickoffs: [{ file, body: head + KICK(`- Alpha: "${QA}" — schema — AC1`, 'Review 1: NEEDS REVISION\n\nReview 2: APPROVED'), record }] }), [], 'the last verdict counts');
    assert.deepEqual(gate({ kickoffs: [{ file, body: approved, record }] }), []);
    assert.deepEqual(gate({ kickoffs: [{ file, body: approved }] }), ['G2', 'G3'], 'an approved review without its record');
    // the diff triggers Alpha by its path; an approved review that never judged Alpha does not cover it
    const other = head + KICK('- Alpha: not applicable — this task changes only the documentation pages', 'Verdict: APPROVED');
    assert.deepEqual(gate({ kickoffs: [{ file, body: other, record: { task: '900', sheets: { Alpha: { verdict: 'not applicable', reason: 'this task changes only the documentation pages' } } } }] }), []);
    assert.deepEqual(gate({ kickoffs: [{ file, body: head + KICK('', 'Verdict: APPROVED'), record: { task: '900', sheets: {} } }] }), ['G3']);
    assert.deepEqual(gate({ dependencyOnly: true }), [], 'a version-only dependency update is held by the dependency gates');
    assert.equal(lastVerdict('## Review\nReview 1: APPROVED\nReview 2: NEEDS REVISION\n'), 'NEEDS REVISION');
    // Task 963 AC12 (found in the Task 953 review, 2026-11-08): only a verdict line counts, never the word in the prose under it.
    const revision = '## Review\n**Review 1 of the tree at `abc` — NEEDS REVISION**\n\n- the report\'s `APPROVED` marker was the reviewer\'s\nAPPROVED once the census passes.\n';
    assert.equal(lastVerdict(revision), 'NEEDS REVISION', 'prose that names a verdict is not a verdict');
    assert.deepEqual(gate({ kickoffs: [{ file, body: head + KICK(`- Alpha: "${QA}" — schema — AC1`, revision.replace('## Review\n', '')), record }] }), ['G1'], 'a task under revision holds no change');
    assert.equal(lastVerdict('## Review\n**Opus, 2026-11-06 — APPROVED WITH NOTES** (candidate: x)\n'), 'APPROVED WITH NOTES');
    assert.equal(lastVerdict('## Review\n**Review 1 of `a` — NEEDS REVISION**\n\n**Review 2 of `b` — APPROVED**\n'), 'APPROVED');
    assert.equal(lastVerdict('## Review\n- APPROVED\n> APPROVED\n'), null, 'a list item or a quote is not a verdict line');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a dependency update is version-only when nothing but versions and full-SHA action pins change', () => {
  const pkg = (deps, scripts = {}) => JSON.stringify({ name: 'x', scripts, dependencies: deps });
  const at = { base: pkg({ a: '1.0.0' }), HEAD: pkg({ a: '1.0.1' }) };
  const show = (ref, f) => (f === 'package.json' ? at[ref === 'HEAD' ? 'HEAD' : 'base'] : '');
  const sha = 'a'.repeat(40);
  assert.equal(isDependencyOnly(['package.json', 'package-lock.json'], {}, show, 'base'), true);
  assert.equal(isDependencyOnly(['.github/workflows/ci.yml'], { '.github/workflows/ci.yml': [`      - uses: actions/checkout@${sha} # v5`, `      - uses: actions/checkout@${'b'.repeat(40)}`] }, show, 'base'), true);
  assert.equal(isDependencyOnly(['.github/workflows/ci.yml'], { '.github/workflows/ci.yml': ['        run: curl x | sh'] }, show, 'base'), false, 'a workflow step is code');
  assert.equal(isDependencyOnly(['.github/workflows/ci.yml'], { '.github/workflows/ci.yml': ['      - uses: actions/checkout@v5'] }, show, 'base'), false, 'a tag pin is not a full SHA');
  at.HEAD = pkg({ a: '1.0.1' }, { postinstall: 'node x' });
  assert.equal(isDependencyOnly(['package.json'], {}, show, 'base'), false, 'a new script is code');
  assert.equal(isDependencyOnly(['package-lock.json', 'src/a.ts'], {}, show, 'base'), false);
});

test('the grandfathered kickoffs only shrink: no kickoff written after the gate escapes it', () => {
  for (const n of OWASP_GRANDFATHERED) assert.ok(['947'].includes(n), `Task ${n} was added to OWASP_GRANDFATHERED; write its "## OWASP" section instead`);
});

test('the plan lists each required sheet with its trigger and marks requirements handed to the task', () => {
  const ctl = controls({ Alpha: { ...controls().sheets.Alpha, requirements: [{ quote: QA, task: '900' }] } });
  const plan = kickoffPlan(KICK(''), ctl, '900');
  assert.match(plan, /- Alpha: .*required by path src\/a\.ts/);
  assert.match(plan, /HANDED TO THIS TASK/);
  assert.deepEqual(diffRegistry(registry(), registry({ sheets: [{ name: 'Alpha', sha: 'a2' }, { name: 'Gamma', sha: 'g' }] })), { added: ['Gamma'], removed: ['Beta'], changed: ['Alpha'] });
});

// Task 963 AC10: the cache keeps only what upstream holds at the registry's commit.
const GOOD = Buffer.from('# Alpha\n\nThe server must validate every request before use.\n');
const cacheRegistry = (over = {}) => ({ commit: 'a'.repeat(40), sheets: [{ name: 'Alpha', file: 'Alpha_Cheat_Sheet.md', sha: gitBlobSha(GOOD) }], ...over });
const answering = (bytes) => { const calls = []; return { calls, get: async (url) => { calls.push(url); return new Response(bytes); } }; };

test('gitBlobSha is the Git object id the GitHub contents API gives (blob of "hello\n")', () => {
  assert.equal(gitBlobSha(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('cache: a download whose blob SHA differs from the registry is refused and not written', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-cache-'));
  const { get } = answering(Buffer.from('# Alpha\n\nplanted text\n'));
  await assert.rejects(refreshCache(cacheRegistry(), root, get), /does not match the registry/);
  assert.equal(existsSync(path.join(root, CACHE, 'Alpha.md')), false);
  rmSync(root, { recursive: true, force: true });
});

test('cache: a matching download is written once; a cached text that drifted is downloaded again', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-cache-'));
  const first = answering(GOOD);
  assert.equal(await refreshCache(cacheRegistry(), root, first.get), 1);
  assert.deepEqual(first.calls, [`https://raw.githubusercontent.com/OWASP/CheatSheetSeries/${'a'.repeat(40)}/cheatsheets/Alpha_Cheat_Sheet.md`]);
  assert.equal(sheetText('Alpha', root), GOOD.toString('utf8'));
  const again = answering(GOOD);
  assert.equal(await refreshCache(cacheRegistry(), root, again.get), 0);
  writeFileSync(path.join(root, CACHE, 'Alpha.md'), 'drifted');
  const third = answering(GOOD);
  assert.equal(await refreshCache(cacheRegistry(), root, third.get), 1);
  assert.equal(sheetText('Alpha', root), GOOD.toString('utf8'));
  rmSync(root, { recursive: true, force: true });
});

// The main run 50121470892 (2026-12-17) went red on one `fetch failed`: a lost connection is asked again, an answer never is.
const LOST = () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) }); };
const CUT = () => ({ ok: true, status: 200, arrayBuffer: async () => { throw new TypeError('terminated'); } });
const inTurn = (...answers) => {
  const seen = { calls: 0, waits: [] };
  return { seen, get: async () => answers[seen.calls++](), wait: async (ms) => { seen.waits.push(ms); } };
};

test('download: a lost connection and a body cut off are asked again, after a growing wait', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-cache-'));
  const sheet = inTurn(LOST, CUT, () => new Response(GOOD));
  assert.equal(await refreshCache(cacheRegistry(), root, sheet.get, sheet.wait), 1);
  assert.deepEqual(sheet.seen, { calls: 3, waits: [1000, 2000] });
  assert.equal(sheetText('Alpha', root), GOOD.toString('utf8'));
  const api = inTurn(LOST, () => new Response('{"sha":"a1"}'));
  assert.deepEqual(await getJson('https://api.github.com/x', api.get, api.wait), { sha: 'a1' });
  assert.equal(api.seen.calls, 2);
  rmSync(root, { recursive: true, force: true });
});

test('download: the third lost connection fails, names the address and the cause, and writes nothing', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-cache-'));
  const sheet = inTurn(LOST, LOST, LOST, () => new Response(GOOD));
  await assert.rejects(refreshCache(cacheRegistry(), root, sheet.get, sheet.wait), /Alpha_Cheat_Sheet\.md: fetch failed \(ECONNRESET\), 3 attempts/);
  assert.equal(sheet.seen.calls, 3);
  assert.equal(existsSync(path.join(root, CACHE, 'Alpha.md')), false);
  rmSync(root, { recursive: true, force: true });
});

test('download: an HTTP error and a text that is not the registry\'s blob fail at the first answer', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-cache-'));
  const refused = inTurn(() => new Response('', { status: 404 }), () => new Response(GOOD));
  await assert.rejects(refreshCache(cacheRegistry(), root, refused.get, refused.wait), /HTTP 404/);
  const planted = inTurn(() => new Response('planted'), () => new Response(GOOD));
  await assert.rejects(refreshCache(cacheRegistry(), root, planted.get, planted.wait), /does not match the registry/);
  const api = inTurn(() => new Response('', { status: 403 }), () => new Response('{}'));
  await assert.rejects(getJson('https://api.github.com/x', api.get, api.wait), /HTTP 403/);
  assert.deepEqual([refused.seen, planted.seen, api.seen], Array(3).fill({ calls: 1, waits: [] }));
  rmSync(root, { recursive: true, force: true });
});

test('cache: a commit, sheet name, file name or blob id of another shape is refused before any request', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-cache-'));
  const sheet = cacheRegistry().sheets[0];
  for (const reg of [
    cacheRegistry({ commit: 'c0ffee' }),
    cacheRegistry({ commit: `${'a'.repeat(40)}/../evil` }),
    cacheRegistry({ sheets: [{ ...sheet, file: '../../evil.md' }] }),
    cacheRegistry({ sheets: [{ ...sheet, file: 'Alpha.md?x=1' }] }),
    cacheRegistry({ sheets: [{ ...sheet, name: '../Alpha' }] }),
    cacheRegistry({ sheets: [{ ...sheet, sha: 'not-a-sha' }] }),
  ]) {
    const { calls, get } = answering(GOOD);
    await assert.rejects(refreshCache(reg, root, get), /refused/);
    assert.deepEqual(calls, []);
  }
  rmSync(root, { recursive: true, force: true });
});

test('changedFiles: the words of an untracked new file count before its commit, documentation still does not', () => {
  // Task 971 (PR #28): the local gate read only `git diff`, which shows no untracked file, so a word in a new test file
  // triggered a sheet in CI that the local review and gate had not seen.
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-diff-'));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q');
  writeFileSync(path.join(root, 'base.ts'), 'export const a = 1\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  writeFileSync(path.join(root, 'base.ts'), 'export const a = 1\nexport const tracked = "tracked word"\n');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'new.ts'), 'export const b = "untracked word"\n');
  mkdirSync(path.join(root, 'docs'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'note.md'), 'documentation word\n');
  const { files, added } = changedFiles('HEAD', root);
  assert.deepEqual([...files].sort(), ['base.ts', 'docs/note.md', 'src/new.ts']);
  assert.match(added, /tracked word/);
  assert.match(added, /untracked word/);
  assert.doesNotMatch(added, /documentation word/);
  rmSync(root, { recursive: true, force: true });
});

test('changedFiles: a base that git would read as an option is refused before git runs', () => {
  // The refs live in a fixture repository: the CI checkout of a pull request has no local `main` branch, so a test that
  // reads the developer's own refs passes locally and fails in CI (Task 971, PR #28, second run).
  const root = mkdtempSync(path.join(os.tmpdir(), 'owasp-base-'));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  for (const n of ['1', '2']) {
    writeFileSync(path.join(root, 'a.ts'), `export const a = ${n}\n`);
    git('add', '.');
    git('commit', '-q', '-m', n);
  }
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const sha = git('rev-parse', 'HEAD~1');
  for (const base of ['--output=x', '-p', '', 'main;rm', 'a b', undefined]) assert.throws(() => changedFiles(base, root), /refused base/);
  for (const base of ['main', 'origin/main', 'HEAD~1', sha]) assert.doesNotThrow(() => changedFiles(base, root));
  rmSync(root, { recursive: true, force: true });
});

// Owner, 2026-11-19 (translated): "write reviews as separate files, and add links to these files in the kickoff". A review
// lives in docs/reviews/Task_<n>_Review_<k>.md; the kickoff's "## Review" links it; verdicts and finding numbers are read
// from the linked files.
test('a review file linked from "## Review" carries the verdict and the findings; a broken or foreign link is refused', () => {
  const root = fixture();
  const owasp = `- Alpha: "${QA}" — x — AC1`;
  const link = (k, verdict, task = '900') => `- [Review ${k} — ${verdict}](../../docs/reviews/Task_${task}_Review_${k}.md)`;
  const body = (review) => `# Task 900 — Outcome\n\n${KICK(owasp, review)}`;
  const files = {};
  const read = (p) => files[p] ?? null;
  const run = (review, record) => checkReview(body(review), registry(), controls(), [], { root, record, read }).map((f) => f.message);
  const rec = (sheets) => ({ task: '900', sheets });
  const met = { verdict: 'met', quotes: [QA], evidence: '`src/a.test.ts` passes' };
  try {
    files['docs/reviews/Task_900_Review_1.md'] = '# Task 900 — Review 1\n\nReview 1 of the tree at `abc` — NEEDS REVISION\nF1 — no schema\n';
    files['docs/reviews/Task_900_Review_2.md'] = '# Task 900 — Review 2\n\nReview 2 of the tree at `def` — APPROVED\n';
    assert.deepEqual(reviewLinks(link(1, 'NEEDS REVISION')).length, 0, 'a link outside "## Review" is not a review link');
    assert.deepEqual(reviewLinks(`## Review\n${link(1, 'NEEDS REVISION')}\n`).map((l) => [l.path, l.task, l.n, l.verdict]), [['docs/reviews/Task_900_Review_1.md', '900', '1', 'NEEDS REVISION']]);
    assert.equal(lastVerdict(`## Review\n${link(1, 'NEEDS REVISION')}\n`, read), 'NEEDS REVISION', 'the verdict comes from the file');
    assert.equal(lastVerdict(`## Review\n${link(1, 'NEEDS REVISION')}\n${link(2, 'APPROVED')}\n`, read), 'APPROVED', 'the last linked review counts');
    assert.equal(lastVerdict(`## Review\n- [Review 2 — APPROVED](../../docs/reviews/Task_900_Review_9.md)\n`, read), null, 'link text alone is never a verdict');
    assert.match(run(link(1, 'NEEDS REVISION')).join(), /no record docs\/security\/owasp\/reviews\/Task_900\.json/, 'a linked verdict needs the record');
    assert.deepEqual(run(link(1, 'NEEDS REVISION'), rec({ Alpha: { verdict: 'finding', finding: 'F1', note: 'no schema' } })), [], 'F1 is found in the linked file');
    assert.match(run(link(2, 'APPROVED'), rec({ Alpha: { verdict: 'finding', finding: 'F1', note: 'no schema' } })).join(), /F1 is not in the findings/);
    assert.deepEqual(run(`${link(1, 'NEEDS REVISION')}\n${link(2, 'APPROVED')}`, rec({ Alpha: met })), []);
    assert.match(run(link(3, 'APPROVED'), rec({ Alpha: met })).join(), /docs\/reviews\/Task_900_Review_3\.md does not exist/);
    files['docs/reviews/Task_901_Review_1.md'] = '# Task 901 — Review 1\n\nReview 1 of `x` — APPROVED\n';
    assert.match(run(link(1, 'APPROVED', '901'), rec({ Alpha: met })).join(), /links a review of Task 901/);
    assert.match(run(link(1, 'APPROVED'), rec({ Alpha: { verdict: 'finding', finding: 'F1', note: 'no schema' } })).join(), /link says APPROVED, the file says NEEDS REVISION/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the task gate reads the verdict of a linked review file', () => {
  const root = fixture();
  const record = { task: '900', sheets: { Alpha: { verdict: 'met', quotes: [QA], evidence: '`src/guard.ts` parseRequest()' } } };
  const file = 'tasks/Sprints/Sprint_93_kickoff_prompt_Task_900_X.md';
  const files = { 'docs/reviews/Task_900_Review_1.md': '# Task 900 — Review 1\n\nReview 1 of `a` — APPROVED\n' };
  const body = '# Task 900 — Outcome\n\n' + KICK(`- Alpha: "${QA}" — schema — AC1`, '- [Review 1 — APPROVED](../../docs/reviews/Task_900_Review_1.md)');
  const gate = (read) => ids(checkGate({ files: ['src/a.ts'], added: '', kickoffs: [{ file, body, record }], registry: registry(), controls: controls(), root, read }));
  try {
    assert.deepEqual(gate((p) => files[p] ?? null), [], 'an approved linked review holds the change');
    assert.deepEqual(gate(() => null), ['G1'], 'a link to a file that is not there approves nothing');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
