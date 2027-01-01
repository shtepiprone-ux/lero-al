// node --test scripts/quality/source-lines.test.mjs
// The gate of checklist A3: a record whose quote is not in the source it names is refused. No test reaches the network:
// the pages come from `get`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { Readable } from 'node:stream';
import * as gate from './source-lines.mjs';
import { DOC_SITES, allowedPage, citedText, fileProblems, pageText, quoteProblem, recordProblems, sourceLines } from './source-lines.mjs';
import { checkFile } from './check-files.mjs';

const SENTENCE = 'Automatically follow redirects only when the address is known.';
const line = (n = 1, quote = SENTENCE, source = 'https://nodejs.org/api/globals.html') => `  - S${n} — the request follows no redirect — "${quote}" — ${source}`;
const review = ({ lines = [line()], findings = ['- **F1 (Low)** — `a.mjs:1` follows a redirect (S1)'] } = {}) => ['# Task 1220 — Review 1', '', '## Findings', '', ...findings, '', '## Checklist V', '', '- V0 done — 1 source line', ...lines, '- V1 done — `x`', ''].join('\n');
const kickoff = ({ fix = 'Fix: refuse the redirect (S1)', lines = [line()], revision = [] } = {}) => ['# Task 1220 — x', '', '## Cause', fix, '', ...revision, '', '## Checklist D', '', '- D0 done — 1 source line', ...lines, '- D1 done — `x`', ''].join('\n');
const page = (body, { type = 'text/html; charset=utf-8', status = 200 } = {}) => async () => new Response(body, { status, headers: { 'content-type': type } });
const messages = (list) => list.map((f) => f.message).join('\n');
const look = async (body, get) => messages((await fileProblems(body, { get })).findings);

test('a source line is its choice, its quote and its source; every other shape is broken', () => {
  assert.deepEqual(sourceLines(line()), [{ id: 'S1', choice: 'the request follows no redirect', quote: SENTENCE, source: 'https://nodejs.org/api/globals.html', line: 1 }]);
  assert.equal(sourceLines('- S2 — a — "say "yes" to it now — ok" — `docs/a.md:3`')[0].quote, 'say "yes" to it now — ok');
  assert.equal(sourceLines('- S2 — a — "one two" — `docs/a.md:3`')[0].source, 'docs/a.md:3');
  for (const broken of ['- S1 — a choice', '- S1 — a — "quote"', '- S1 — "quote" — docs/a.md:1', '- S1 — a — "" — docs/a.md:1', '- S1 — a — "quote" — the Node documentation', '- S1']) assert.equal(sourceLines(broken)[0].broken, true, broken);
  assert.deepEqual(sourceLines('- Scope\n- S is a letter\ntext S1 — a'), []);
});

test('a record without source lines under its item 0 is refused, and so is a text without a record', () => {
  assert.deepEqual(recordProblems(review()), []);
  assert.deepEqual(recordProblems(kickoff()), []);
  assert.match(messages(recordProblems(review({ lines: [], findings: [] }))), /"## Checklist V" has no source line under V0/);
  assert.match(messages(recordProblems(kickoff({ lines: [], fix: '' }))), /"## Checklist D" has no source line under D0/);
  assert.match(messages(recordProblems('# R\n\n## Checklist I\n\n- I0 done — read: the Node documentation\n- I1 done — `x`\n  - S1 — a — "one two three four five six" — docs/a.md:1\n')), /no source line under I0/, 'a source line under another item does not count');
  assert.match(messages(recordProblems('# R\n\n## Checklist I\n\n- I1 done — `x`\n')), /no source line under I0/);
  assert.match(messages(recordProblems('')), /holds no "## Checklist D"/, 'an empty file');
});

test('each of the four records holds its source lines under its own item: D0, I0, V0 and, for a handoff, H3', () => {
  for (const [letter, item] of [['D', 'D0'], ['I', 'I0'], ['V', 'V0'], ['H', 'H3']]) {
    const record = (...lines) => [`# R`, '', `## Checklist ${letter}`, '', `- ${letter}1 done — \`x\``, `- ${item} done — 1 source line`, ...lines, `- ${letter}4, ${letter}5 done — \`y\``, ''].join('\n');
    assert.deepEqual(recordProblems(record(line())), [], `${letter}: a source line under ${item}`);
    const bare = recordProblems(record());
    assert.equal(bare.length, 1, letter);
    assert.match(bare[0].message, new RegExp(`"## Checklist ${letter}" has no source line under ${item}:`), letter);
    assert.equal(bare[0].line, 6, `${letter}: at the ${item} line`);
  }
  const elsewhere = ['# R', '', '## Checklist H', '', '- H1 done — `x`', line(), '- H3 done — one block', '- H4 done — `y`', ''].join('\n');
  assert.match(messages(recordProblems(elsewhere)), /no source line under H3/, 'a source line under H1 does not count for H3');
  assert.match(messages(recordProblems('# R\n\n## Checklist H\n\n- H1 done — `x`\n')), /no source line under H3/, 'a record with no H3 line');
  assert.match(messages(recordProblems('')), /holds no "## Checklist D", "## Checklist I", "## Checklist V" or "## Checklist H" record/);
});

test('every record of a report is held to item 0, one for each revision', () => {
  const second = (lines) => ['# Report', '', '## Checklist I', '', '- I0 done — 1 source line', line(), '- I1 done — `x`', '', '## Revision 1', '', '## Checklist I', '', '- I0 done — read the docs', ...lines, '- I1 done — `y`', ''].join('\n');
  const refused = recordProblems(second([]));
  assert.equal(refused.length, 1);
  assert.match(refused[0].message, /"## Checklist I" has no source line under I0/);
  assert.equal(refused[0].line, 13, 'at the I0 line of the second record');
  assert.deepEqual(recordProblems(second([line(2)])), []);
  const firstBare = ['# Report', '', '## Checklist I', '', '- I0 done — x', '- I1 done — `x`', '', '## Revision 1', '', '## Checklist I', '', '- I0 done — 1 source line', line(), '- I1 done — `y`', ''].join('\n');
  assert.deepEqual(recordProblems(firstBare).map((f) => f.line), [5], 'the first record is refused at its own line');
});

test('the fix, each revision item and each finding name a source line of the file', () => {
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: refuse the redirect' }))), /Fix names no source line/);
  assert.match(messages(recordProblems(review({ findings: ['- **F1 (Low)** — x (S1)', '- **F2 (Low)** — y'] }))), /^F2 names no source line/);
  assert.match(messages(recordProblems(review({ findings: ['- **F1 (Low)** — x (S7)'] }))), /F1 names S7, which is no source line/);
  assert.match(messages(recordProblems(kickoff({ revision: ['## Revision 1', '', '- R1-1 (F1) do it', '- R1-2 (F2) do it', '  as the page says (S1)'] }))), /^R1-1 names no source line: add \(S<n>\)$/);
});

test('a source line is named only in a parenthesis that starts with it: (S1), (S1, S3), (S1: the line it rests on)', () => {
  const two = [line(1), line(3)];
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: follow the S3 bucket policy', lines: two }))), /Fix names no source line/, 'a token S3 in running text names nothing');
  assert.deepEqual(recordProblems(review({ findings: ['- **F1 (Low)** — PKCE must use S256 (S1)'] })), [], 'S256 is the name of a method, not a source line');
  assert.deepEqual(recordProblems(kickoff({ fix: 'Fix: refuse it (S1, S3)', lines: two })), []);
  assert.deepEqual(recordProblems(kickoff({ fix: 'Fix: refuse it (S1: the page says so)', lines: two })), []);
  assert.match(messages(recordProblems(review({ findings: ['- **F1 (Low)** — x (S3), y'] }))), /F1 names S3, which is no source line of this file/, 'a comma after the id ends it too');
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: refuse it (S1, S9)', lines: two }))), /Fix names S9, which is no source line of this file/);
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: refuse it (S<n>)', lines: two }))), /Fix names no source line/);
});

test('a Fix that wraps onto unindented lines is read to its empty line or heading, as the template lays it out', () => {
  assert.deepEqual(recordProblems(kickoff({ fix: 'Fix: refuse the redirect, because the page\nsays so (S1).' })), []);
  assert.deepEqual(recordProblems(kickoff({ fix: 'Fix: refuse the redirect, because the page\nsays so\nand the template wraps it twice (S1).' })), []);
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: refuse the redirect, because the page\nsays so on every line.' }))), /Fix names no source line/);
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: refuse the redirect\n\nthe page says so (S1).' }))), /Fix names no source line/, 'an empty line ends the Fix');
  assert.match(messages(recordProblems(kickoff({ fix: 'Fix: refuse the redirect\n## Scope\nsays so (S1).' }))), /Fix names no source line/, 'a heading ends the Fix');
});

test('a finding in the template of secure-code-review.md §4 names its source line as (S<n>), like the bulleted form', () => {
  const template = (references, status = 'Status: open') => ['F1 — the page check is skipped', 'Severity: High      Category: Requests      CWE: —', 'Location: `a.mjs:1`', 'Description: x', `References: ${references}`, status];
  const refused = recordProblems(review({ findings: template('none') }));
  assert.equal(refused.length, 1, messages(refused));
  assert.match(refused[0].message, /^F1 names no source line: add \(S<n>\)$/);
  assert.equal(refused[0].line, 5, 'at the `F1 — ` line');
  assert.deepEqual(recordProblems(review({ findings: template('OWASP SSRF sheet: "then ensure the HTTP client connects only to validated addresses" (S1)') })), []);
  assert.match(messages(recordProblems(review({ findings: template('the sheet (S7)') }))), /F1 names S7, which is no source line/);
  assert.match(messages(recordProblems(review({ findings: template('the sheet S1, a token in the text') }))), /^F1 names no source line/, 'a bare token names nothing');
  const two = recordProblems(review({ findings: [...template('(S1)'), '', 'F2 — the second', 'Severity: Low', 'References: none'] }));
  assert.deepEqual(two.map((f) => [f.message.split(' ')[0], f.line]), [['F2', 12]], 'an empty line ends a finding: only F2 is refused, at its own line');
  assert.deepEqual(recordProblems(review({ findings: ['F1 — x', 'Severity: Low', '', 'the source is (S1)'] })).map((f) => f.line), [5], 'a sentence after the empty line is no part of the finding');
  const heading = (body) => review({ findings: ['### F1 — Low — the catalog is not re-saved', '', ...body] });
  assert.match(messages(recordProblems(heading(['- Where: `a.json`', '- Recommendation: R2-1']))), /^F1 names no source line/, 'the `### F<n> — ` form, whose lines follow the empty line under the heading');
  assert.deepEqual(recordProblems(heading(['- Where: `a.json`', '', '- Recommendation: R2-1 (S1)'])), []);
  assert.deepEqual(recordProblems(review({ findings: ['### F1 — Low — x (S1)', '', '- Where: a', '', '### F2 — Low — y', '', '- Source: (S1)'] })), [], 'a heading ends the section');
  assert.match(messages(recordProblems(review({ findings: ['### F1 — Low — x (S1)', '', '### F2 — Low — y', '', '- Where: a'] }))), /^F2 names no source line/);
  const rules = (rel, body) => checkFile(rel, Buffer.from(body, 'utf8'), { exists: () => true }).filter((f) => f.rule === 'source-line').map((f) => f.message).join('\n');
  assert.match(rules('docs/reviews/Task_1220_Review_1.md', review({ findings: template('none') })), /F1 names no source line/);
  assert.equal(rules('docs/reviews/Task_1220_Review_1.md', review({ findings: template('(S1)') })), '');
  assert.equal(rules('docs/reviews/Task_1000_Review_1.md', review({ findings: template('none') })), '', 'a review of Task 1000, before Task 1220, is left as it is');
});

test('a finding written as a list item with its severity, `- F<n> (High, …`, names its source line as (S<n>); `- F1 is fixed: …` is a fact', () => {
  const F11 = '- F1 (High, CodeQL alert 19) `a.mjs:49` mixes an unanchored and an anchored alternative. Fix: two checks.';
  const refused = recordProblems(review({ findings: [F11] }));
  assert.equal(refused.length, 1, messages(refused));
  assert.match(refused[0].message, /^F1 names no source line: add \(S<n>\)$/);
  assert.equal(refused[0].line, 5, 'at the line of the finding');
  assert.deepEqual(recordProblems(review({ findings: [`${F11} (S1)`] })), []);
  for (const severity of ['Critical', 'High', 'Medium', 'Low']) assert.match(messages(recordProblems(review({ findings: [`- F1 (${severity}) x`] }))), /^F1 names no source line/, severity);
  assert.deepEqual(recordProblems(review({ findings: [F11, '  names the page it rests on (S1).'] })), [], 'its indented lines are part of the finding');
  assert.match(messages(recordProblems(review({ findings: [F11, '  and says more.'] }))), /^F1 names no source line/);
  assert.match(messages(recordProblems(review({ findings: [`${F11} (S7)`] }))), /F1 names S7, which is no source line/);
  assert.deepEqual(recordProblems(review({ findings: ['- F1 (High, x) y (S1)', '- F2 (Low, x) z (S1)'] })), []);
  assert.deepEqual(recordProblems(review({ findings: ['- F1 (High, x) y (S1)', '- F2 (Low, x) z'] })).map((f) => [f.message.split(' ')[0], f.line]), [['F2', 6]], 'each finding is read by itself');
  for (const fact of ['- F1 is fixed: the real page shows four templates over four cards.', '- F1 (fixed) the page shows four cards.', '- F1 (Highly visible) x', '- F1 (high) x', '- F1 (Lowest) x']) assert.deepEqual(recordProblems(review({ findings: [fact] })), [], fact);
  const rules = (rel, body) => checkFile(rel, Buffer.from(body, 'utf8'), { exists: () => true }).filter((f) => f.rule === 'source-line').map((f) => f.message).join('\n');
  assert.match(rules('docs/reviews/Task_1220_Review_1.md', review({ findings: [F11] })), /F1 names no source line/);
  assert.equal(rules('docs/reviews/Task_1220_Review_1.md', review({ findings: [`${F11} (S1)`] })), '');
  assert.equal(rules('docs/reviews/Task_1002_Review_3.md', review({ findings: [F11] })), '', 'a review of Task 1002, before Task 1220, is left as it is');
});

test('a finding written as a list item with its severity and no parentheses, `- F<n> Medium — …`, names its source line as (S<n>)', () => {
  const F12 = '- F1 Medium — `a.mjs:104`: the unit of a request holds every header.';
  const refused = recordProblems(review({ findings: [F12] }));
  assert.equal(refused.length, 1, messages(refused));
  assert.match(refused[0].message, /^F1 names no source line: add \(S<n>\)$/);
  assert.equal(refused[0].line, 5, 'at the line of the finding');
  assert.deepEqual(recordProblems(review({ findings: [`${F12} (S1)`] })), []);
  for (const severity of ['Critical', 'High', 'Medium', 'Low']) {
    assert.match(messages(recordProblems(review({ findings: [`- F1 ${severity} — x`] }))), /^F1 names no source line/, severity);
    assert.deepEqual(recordProblems(review({ findings: [`- F1 ${severity} — x (S1)`] })), [], severity);
  }
  assert.deepEqual(recordProblems(review({ findings: [F12, '  Both scripts send to the origin (S1).'] })), [], 'its indented lines are part of the finding');
  assert.match(messages(recordProblems(review({ findings: [F12, '  and says more.'] }))), /^F1 names no source line/);
  assert.match(messages(recordProblems(review({ findings: [`${F12} (S7)`] }))), /F1 names S7, which is no source line/);
  assert.deepEqual(recordProblems(review({ findings: ['- F1 High — x (S1)', '- F2 Low — y'] })).map((f) => [f.message.split(' ')[0], f.line]), [['F2', 6]], 'each finding is read by itself');
  for (const fact of ['- F1 Medium', '- F1 Medium: x', '- F1 Medium - x', '- F1 Mediumish — x', '- F1 medium — x', '- F1 is fixed: the real page shows four templates over four cards.', '- F1 fixed — x']) assert.deepEqual(recordProblems(review({ findings: [fact] })), [], fact);
  const rules = (rel, body) => checkFile(rel, Buffer.from(body, 'utf8'), { exists: () => true }).filter((f) => f.rule === 'source-line').map((f) => f.message).join('\n');
  assert.match(rules('docs/reviews/Task_1220_Review_1.md', review({ findings: [F12] })), /F1 names no source line/);
  assert.equal(rules('docs/reviews/Task_1220_Review_1.md', review({ findings: [`${F12} (S1)`] })), '');
  assert.equal(rules('docs/reviews/Task_1129_Review_1.md', review({ findings: [F12] })), '', 'a review of Task 1129, before Task 1220, is left as it is');
});

test('a source line counts only under the item of its record, up to the next item of that record, and a choice cannot name another', () => {
  const file = ({ findings = ['- **F1 (Low)** — x (S1)'], before = [], after = [] } = {}) => ['# Task 1220 — Review 1', '', '## Findings', '', ...findings, '', ...before, '## Checklist V', '', '- V0 done — 1 source line', line(1), '- V1 done — `x`', ...after, ''].join('\n');
  const lines = (body) => recordProblems(body).map((f) => `${f.line}: ${f.message}`);
  assert.deepEqual(lines(file()), []);
  const stray = lines(file({ findings: ['- **F1 (Low)** — x (S1)', '- **F2 (Low)** — y (S2)'], after: ['- V3 done — `y`', line(2), '- V4 done — `z`'] }));
  assert.equal(stray.length, 2, stray.join('\n'));
  assert.ok(stray.some((m) => /^14: S2 stands outside the source lines of its record: put it under V0 \(checklist A3\)$/.test(m)), `refused at the line of S2: ${stray.join('\n')}`);
  assert.ok(stray.some((m) => /^6: F2 names S2, which is no source line of this file/.test(m)), `and the finding cannot name it: ${stray.join('\n')}`);
  assert.match(lines(file({ before: [line(2)] })).join('\n'), /^7: S2 stands outside/m, 'a source line before its record, under "## Findings"');
  assert.match(lines(['# R', '', '## Checklist I', '', '- I1 done — `x`', line(1), '- I0 done — 1 source line'].join('\n')).join('\n'), /^6: S1 stands outside the source lines of its record: put it under I0/m, 'before its item');
  const handoff = (...body) => ['# Handoff', '', '## Checklist H', '', '- H1 done — `x`', ...body, '- H3 done — one block', line(1), '- H4, H5 done — `y`', ''].join('\n');
  assert.deepEqual(recordProblems(handoff()), []);
  assert.match(lines(handoff(line(2))).join('\n'), /^6: S2 stands outside the source lines of its record: put it under H3/m, 'under H1');
  const report = ['# Report', '', '## Checklist I', '', '- I0 done — 1 source line', line(1), '- I1 done — `x`', '', '## Revision 1', '', '## Checklist I', '', '- I0 done — 1 source line', line(2), '- I1 done — `y`', ''].join('\n');
  assert.deepEqual(recordProblems(report), [], 'each record of a report holds its own');
  assert.match(lines(`${report}\n${line(3)}\n`).join('\n'), /S3 stands outside/, 'after the last record');
});

test('a quote of fewer than six words and a line not in the form are refused', () => {
  assert.match(messages(recordProblems(review({ lines: [line(1, 'follow redirects')] }))), /fewer than 6 words/);
  assert.match(messages(recordProblems(review({ lines: [line(), '  - S2 — read the Node documentation'] }))), /S2 is not in the form/);
});

test('a quote that is in the page passes; one that is not there, or stands only in a script, is refused', async () => {
  const html = (inner) => page(`<!DOCTYPE html><body><p>Automatically <code>follow</code> redirects&nbsp;only when the\n address is known.</p>${inner}</body>`);
  assert.equal(await look(review(), html('')), '');
  assert.equal(await look(review(), page(`# T\n\nAutomatically \`follow\` redirects only\nwhen the [address](x) is known.\n`, { type: 'text/markdown' })), '');
  assert.match(await look(review(), page('<p>Never follow redirects.</p>')), /S1: the quote is not in https:\/\/nodejs\.org/);
  assert.match(await look(review(), page(`<p>x</p><script>const a = "${SENTENCE}"</script><template>${SENTENCE}</template>`)), /the quote is not in/);
});

test('a page that cannot be read confirms nothing: an error, a redirect, another type, a page too long', async () => {
  assert.match(await look(review(), async () => { throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') }); }), /could not be read \(unexpected redirect\)/);
  assert.match(await look(review(), page(SENTENCE, { status: 404 })), /could not be read \(HTTP 404\)/);
  assert.match(await look(review(), page(SENTENCE, { type: 'application/pdf' })), /not text/);
  assert.match(await look(review(), async () => ({ ok: true, headers: new Headers({ 'content-type': 'text/plain' }), body: (async function* () { for (let i = 0; i < 30; i++) yield new Uint8Array(1024 * 1024); })() })), /longer than/);
  let options;
  await pageText('https://nodejs.org/', async (_, o) => { options = o; return new Response('x', { headers: { 'content-type': 'text/plain' } }); });
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  assert.ok(options.signal instanceof AbortSignal);
});

test('only a page of the documentation sites is opened, over https', async () => {
  for (const ok of ['https://nodejs.org/api/fs.html#x', 'https://docs.docker.com/engine/network/port-publishing/', 'https://docs.sentry.io/concepts/key-terms/dsn-explainer/', 'https://raw.githubusercontent.com/nodejs/node/main/a.md', 'https://raw.githubusercontent.com/systemd/systemd-stable/v255.4/man/resolvectl.xml']) assert.equal(allowedPage(ok), true, ok);
  for (const no of ['http://nodejs.org/', 'https://hub.docker.com/_/alpine', 'https://docs.docker.com.evil.example/', 'https://docs.sentry.io.evil.example/', 'https://sentry.io/', 'https://nodejs.org.evil.example/', 'https://evil.example/nodejs.org', 'https://u:p@nodejs.org/', 'https://nodejs.org:8443/', 'https://127.0.0.1/', 'https://localhost/', 'file:///c:/a', 'https://raw.githubusercontent.com/someone/x/main/a.md', 'https://raw.githubusercontent.com/nodejsx/a.md', 'https://raw.githubusercontent.com/systemdx/a.md', 'nodejs.org']) assert.equal(allowedPage(no), false, no);
  for (const site of DOC_SITES) assert.equal(allowedPage(`https://${site}${site.includes('/') ? 'a/b.md' : '/a'}`), true, site);
  let opened = 0;
  assert.match(await quoteProblem({ id: 'S1', quote: SENTENCE, source: 'https://evil.example/a' }, { get: async () => { opened++; } }), /not an https page of the documentation sites/);
  assert.equal(opened, 0);
});

const answer = (...list) => (_host, _options, callback) => callback(null, list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
const lookedUp = (resolver, options = { all: true }) => new Promise((resolve) => gate.safeLookup(resolver)('nodejs.org', options, (...args) => resolve(args)));

test('the lookup of a page refuses a name that resolves to any special-purpose address of the SSRF sheet', async () => {
  const special = ['127.0.0.1', '0.1.2.3', '10.0.0.1', '172.16.5.5', '172.31.255.255', '192.168.1.1', '169.254.169.254', '169.254.170.2', '224.0.0.1', '::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'ff02::1', '::', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '64:ff9b:1::1'];
  for (const address of special) for (const options of [{ all: true }, { all: false }, {}]) {
    const [err, ...rest] = await lookedUp(answer(address), options);
    assert.match(err?.message ?? '', /nodejs\.org resolves to .+, a special-purpose address/, `${address} ${JSON.stringify(options)}`);
    assert.deepEqual(rest, [], 'no address is handed on');
  }
  const [mixed] = await lookedUp(answer('93.184.216.34', '127.0.0.1'));
  assert.match(mixed.message, /resolves to 127\.0\.0\.1/, 'one special address among public ones refuses the name');
  for (const odd of [[], ['not-an-address']]) assert.match((await lookedUp(answer(...odd)))[0]?.message ?? '', /special-purpose address|no address/, JSON.stringify(odd));
});

test('the lookup of a page hands a public address on in the form the caller asked for, and passes a resolver error on', async () => {
  const addresses = [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }];
  const resolver = (_host, _options, callback) => callback(null, addresses);
  assert.deepEqual(await lookedUp(resolver, { all: true }), [null, addresses], 'all: true answers the array (net.connect with autoSelectFamily)');
  assert.deepEqual(await lookedUp(resolver, {}), [null, '93.184.216.34', 4], 'otherwise one address and its family');
  for (const near of ['11.0.0.1', '126.255.255.255', '128.0.0.1', '172.15.255.255', '172.32.0.1', '192.167.255.255', '192.169.0.1', '169.253.255.255', '169.255.0.1', '223.255.255.255', '2001:db8::1']) assert.deepEqual((await lookedUp(answer(near)))[0], null, `${near} lies outside every range`);
  let asked;
  await lookedUp((host, options, callback) => { asked = { host, options }; callback(null, addresses); }, { family: 4 });
  assert.deepEqual(asked, { host: 'nodejs.org', options: { family: 4, all: true } }, 'the resolver is always asked for every address');
  const failure = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
  assert.equal((await lookedUp((_h, _o, callback) => callback(failure)))[0], failure);
});

test('a page is requested with https.request and the checking lookup; a redirect and a status outside 200-299 are refused', async () => {
  const fake = (status, body = 'x', headers = { 'content-type': 'text/plain' }) => {
    const seen = {};
    const request = (url, options, callback) => {
      Object.assign(seen, { url, options });
      return Object.assign(new EventEmitter(), { end: () => callback(Object.assign(Readable.from([Buffer.from(body)]), { statusCode: status, headers })) });
    };
    return { seen, request };
  };
  const lookup = () => {};
  const signal = AbortSignal.timeout(1000);
  const ok = fake(200);
  const r = await gate.secureGet(lookup, ok.request)('https://nodejs.org/api/fs.html', { signal, headers: { accept: 'text/html' } });
  assert.deepEqual([r.ok, r.status, r.headers.get('Content-Type'), r.headers.get('x-none')], [true, 200, 'text/plain', null]);
  assert.equal((await Array.fromAsync(r.body)).join(''), 'x');
  assert.equal(ok.seen.url, 'https://nodejs.org/api/fs.html');
  assert.deepEqual([ok.seen.options.method, ok.seen.options.lookup, ok.seen.options.signal, ok.seen.options.headers], ['GET', lookup, signal, { accept: 'text/html' }]);
  assert.deepEqual(await pageText('https://nodejs.org/', gate.secureGet(lookup, fake(200).request)), 'x');
  assert.equal((await gate.secureGet(lookup, fake(404).request)('https://nodejs.org/', {})).ok, false);
  await assert.rejects(pageText('https://nodejs.org/', gate.secureGet(lookup, fake(404).request)), /HTTP 404/);
  for (const status of [301, 302, 307, 308]) await assert.rejects(gate.secureGet(lookup, fake(status).request)('https://nodejs.org/', {}), /unexpected redirect/, String(status));
});

test('a page whose host resolves to a special-purpose address is refused before any request is sent', async () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    let asked = 0;
    const resolver = (host, options, callback) => { asked++; answer(address)(host, options, callback); };
    await assert.rejects(pageText('https://nodejs.org/api/fs.html', gate.secureGet(gate.safeLookup(resolver))), /special-purpose address/, address);
    assert.equal(asked, 1, `${address}: one lookup, no second one`);
  }
});

// The default client of the gate is the checking one. `t.mock.method` replaces `globalThis.fetch` and the `request` of the
// default export of `node:https` (the object `secureGet` reads at each call) and restores both when the test ends
// (https://nodejs.org/docs/latest-v22.x/api/test.html, `context.mock`), so no test reaches the network.
const noFetch = (t) => t.mock.method(globalThis, 'fetch', () => { throw new Error('the gate must not read a page with fetch'); });
const answering = (t, body) => {
  const seen = [];
  t.mock.method(https, 'request', (url, options, callback) => {
    seen.push({ url, options });
    return Object.assign(new EventEmitter(), { end: () => callback(Object.assign(Readable.from([Buffer.from(body)]), { statusCode: 200, headers: { 'content-type': 'text/html' } })) });
  });
  return seen;
};

test('with no `get`, a quote is looked up through the checking request, never fetch: the default of quoteProblem', async (t) => {
  const fetched = noFetch(t);
  const seen = answering(t, `<p>${SENTENCE}</p>`);
  assert.deepEqual((await fileProblems(review())).findings, [], 'the path of the command line and of check-files');
  assert.equal(await quoteProblem({ id: 'S1', quote: SENTENCE, source: 'https://nodejs.org/api/globals.html' }), null);
  assert.equal(fetched.mock.callCount(), 0, 'fetch connects to an address nobody checked');
  assert.equal(seen.length, 2, 'both lookups went through https.request');
  assert.equal(seen[0].url, 'https://nodejs.org/api/globals.html');
  assert.equal(typeof seen[0].options.lookup, 'function', 'with the checking lookup');
});

test('with no `get`, pageText uses the checking request, never fetch', async (t) => {
  const fetched = noFetch(t);
  const seen = answering(t, `<p>${SENTENCE}</p>`);
  assert.equal(await pageText('https://nodejs.org/api/globals.html'), SENTENCE);
  assert.equal(fetched.mock.callCount(), 0);
  assert.equal(seen.length, 1);
  assert.equal(typeof seen[0].options.lookup, 'function');
});

test('a page cited twice is read once', async () => {
  let opened = 0;
  const get = async () => { opened++; return new Response(`<p>${SENTENCE}</p>`, { headers: { 'content-type': 'text/html' } }); };
  const two = review({ lines: [line(1), line(2, SENTENCE, 'https://nodejs.org/api/globals.html#fetch')] });
  assert.deepEqual((await fileProblems(two, { get })).findings, []);
  assert.equal(opened, 1);
});

test('a file is quoted from the cited lines; a file outside the project and an environment file are never read', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'source-lines-'));
  try {
    mkdirSync(path.join(root, 'in', 'docs'), { recursive: true });
    writeFileSync(path.join(root, 'out.md'), SENTENCE);
    writeFileSync(path.join(root, 'in', '.env.local'), SENTENCE);
    writeFileSync(path.join(root, 'in', 'docs', 'a.md'), `one\nAutomatically follow redirects\nonly when the address is known.\n${'x\n'.repeat(20)}last sentence of this file here\n`);
    const at = (source, quote = SENTENCE) => quoteProblem({ id: 'S1', quote, source }, { root: path.join(root, 'in') });
    for (const ok of ['docs/a.md', 'docs/a.md:2', 'docs/a.md:2-3']) assert.equal(await at(ok), null, ok);
    for (const no of ['docs/a.md:2-2', 'docs/a.md:9', 'docs/a.md:900']) assert.match(await at(no), /the quote is not in/, no);
    assert.match(await at('docs/a.md:2', 'last sentence of this file here'), /the quote is not in/);
    for (const no of ['../out.md', '.env.local', 'docs/../.env.local:1', 'docs', 'docs/none.md', path.join(root, 'out.md')]) {
      assert.equal(citedText(no, path.join(root, 'in')), null, no);
      assert.match(await at(no), /not a file of the project that may be read/, no);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a link inside the project that points outside it is not followed: links are resolved before the base check', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'source-lines-'));
  try {
    mkdirSync(path.join(root, 'in'));
    mkdirSync(path.join(root, 'out'));
    writeFileSync(path.join(root, 'out', 'x.md'), SENTENCE);
    const link = path.join(root, 'in', 'link');
    symlinkSync(path.join(root, 'out'), link, 'junction');
    try {
      assert.equal(citedText('link/x.md', path.join(root, 'in')), null);
      assert.match(await quoteProblem({ id: 'S1', quote: SENTENCE, source: 'link/x.md' }, { root: path.join(root, 'in') }), /not a file of the project that may be read/);
    } finally { rmSync(link); }
    assert.equal(existsSync(path.join(root, 'out', 'x.md')), true, 'removing the link leaves its target');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('check-files holds the form on every kickoff and review from Task 1220 on, and leaves older records as they are', () => {
  const rules = (rel, body) => checkFile(rel, Buffer.from(body, 'utf8'), { exists: () => true }).filter((f) => f.rule === 'source-line').map((f) => f.message).join('\n');
  const bare = review({ lines: [], findings: [] });
  assert.match(rules('docs/reviews/Task_1220_Review_1.md', bare), /no source line under V0/);
  assert.equal(rules('docs/reviews/Task_1220_Review_1.md', review()), '');
  assert.equal(rules('docs/reviews/Task_1219_Review_5.md', bare), '');
  const design = kickoff({ lines: [], fix: 'Fix: x' });
  assert.match(rules('tasks/Sprints/Sprint_93_kickoff_prompt_Task_1220_X.md', design), /no source line under D0/);
  assert.equal(rules('tasks/Sprints/Sprint_93_kickoff_prompt_Task_1219_X.md', design), '');
});
