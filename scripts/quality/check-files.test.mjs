// node --test scripts/quality/check-files.test.mjs
// One case per rule of check-files.mjs, each with a passing and a failing input. Characters that must not appear
// literally in a source file are built with String.fromCodePoint.
import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularFile, checkFile,brokenLinks, stalePaths, brokenScripts, setScripts, inRepository, kickoffFindings, acceptanceCriteria, AUTOMATED_TEST, sqlStructure, checkPowerShell, checkShell, isShellScript, KICKOFF_SECTIONS } from './check-files.mjs';
import * as cf from './check-files.mjs';
import { createRequire } from 'node:module';

const ch = (cp) => String.fromCodePoint(cp);
const rules = (rel, text, opts) => checkFile(rel, Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8'), opts).map((f) => f.rule);
const none = { exists: () => true };

test('junk files, environment files and build output are refused', () => {
  for (const rel of ['debug.log', 'a/b.bak', 'x.orig', 'p.rej', 'n.nul', 't.tmp', '.x.swp']) assert.ok(rules(rel, 'x', none).includes('junk-file'), rel);
  for (const rel of ['node_modules/a/i.js', '.next/x.js', 'storybook-static/i.html', 'test-results/r.txt', 'coverage/c.json']) assert.ok(rules(rel, '{}', none).includes('junk-file'), rel);
  for (const rel of ['.env', '.env.local', 'app/.env.production']) assert.ok(rules(rel, 'A=1', none).includes('env-file'), rel);
  for (const rel of ['.env.example', 'docs/env.md', 'src/env.ts']) assert.ok(!rules(rel, 'export const a = 1;', none).includes('env-file'), rel);
});

test('git-env (A8): code that points Git at another repository is a finding; a test\'s decoy with its reason is not', () => {
  // The first run of pre-push.mjs (removed on 2026-12-15), 2026-12-13: `{ ...process.env, GIT_DIR: path.join(ROOT, '.git'), GIT_WORK_TREE: copy }`.
  for (const code of [
    "const env = { ...process.env, GIT_DIR: path.join(ROOT, '.git') };",
    "const env = { 'GIT_WORK_TREE': copy };",
    'process.env.GIT_DIR = "/x/.git";',
    "env['GIT_INDEX_FILE'] = 'i';",
    'const GIT_COMMON_DIR = 1; const e = { GIT_COMMON_DIR };',
  ]) assert.ok(rules('scripts/x.mjs', code).includes('git-env'), code);
  assert.deepEqual(rules('scripts/x.mjs', "delete env.GIT_DIR;\nconst re = /^GIT_(DIR|WORK_TREE)$/;\n// GIT_DIR is never set\nconst s = 'GIT_DIR';\n"), [], 'a delete, a pattern, a comment and a string are no assignment');
  assert.deepEqual(rules('scripts/x.test.mjs', "const e = { GIT_DIR: decoy }; // git-env-decoy: the decoy repository this test created\n"), []);
  assert.ok(rules('scripts/x.test.mjs', 'const e = { GIT_DIR: decoy }; // git-env-decoy:\n').includes('git-env'), 'a marker needs its reason');
  assert.ok(rules('scripts/x.mjs', "const e = { GIT_DIR: d }; // git-env-decoy: not a test file\n").includes('git-env'), 'only a test may hold a decoy');
});

test('russian (A11): a letter Ukrainian does not have is a finding in any file; Ukrainian and escapes pass', () => {
  for (const ch of ['\u044b', '\u044d', '\u0451', '\u044a', '\u042b', '\u042d', '\u0401', '\u042a']) {
    assert.ok(rules('docs/x.md', `text ${ch} text\n`).includes('russian'), `U+${ch.codePointAt(0).toString(16)}`);
    assert.ok(rules('src/x.test.ts', `const s = '${ch}';\n`).includes('russian'));
  }
  assert.deepEqual(rules('src/x.ts', 'Ukrainian: \u0457\u0436\u0430\u043a, \u0491\u0430\u043d\u043e\u043a, \u0454\u0432\u0440\u043e, \u0456\u043d\u0448\u0438\u0439\n'), []);
  assert.deepEqual(rules('src/x.test.ts', "const s = '\\u0451\\u0439';\n"), [], 'an escape in the source is not the letter');
});

test('not-english (A11): Markdown prose and quotes hold no Cyrillic; a code span or block may quote the site verbatim; code files are not held by it', () => {
  const uk = 'Прогін';
  assert.ok(rules('docs/new-rule.md', `# Rule\n\nThe step ${uk} runs.\n`).includes('not-english'));
  assert.equal(cf.cyrillicIn(`a\nb ${uk}\n`).line, 2);
  for (const bad of [`The owner chose «${uk}».`, `The owner chose "${uk}".`, `The label “${uk}”.`, `A \`span\` then ${uk}.`,
    `\`\`\`\ncode\n\`\`\`\n${uk}`, `~~~\ncode\n~~~\n${uk}`, `\`\`\`\`\ncode\n\`\`\`\`\n${uk}`, `\`open\n\n${uk}\``, `\`\`two ${uk}\``]) {
    assert.ok(rules('docs/new-rule.md', `# Rule\n\n${bad}\n`).includes('not-english'), bad);
  }
  // The site's Ukrainian quoted verbatim (owner, 2026-12-13, "Allow the quote"): a code span of any backtick run, a
  // fenced block of backticks or tildes, an unclosed fence to the end, a span over two lines of one paragraph.
  for (const ok of [`uk shows \`${uk}\`.`, `\`\`a \` ${uk}\`\``, `\`\`\`\n${uk}\n\`\`\``, `~~~text\n${uk}\n~~~`,
    `\`\`\`\`\n\`\`\`\n${uk}\n\`\`\`\`` , `\`\`\`\n${uk}`, `\`one\n${uk}\``]) {
    assert.deepEqual(rules('docs/new-rule.md', `# Rule\n\n${ok}\n`), [], ok);
  }
  assert.equal(cf.cyrillicIn(cf.markdownProse(`\`${uk}\`\n\`\`\`\n${uk}\n\`\`\`\nline ${uk}\n`)).line, 5, 'lines are kept');
  assert.deepEqual(rules('docs/new-rule.md', '# Rule\n\nThe owner chose "Yes, rewrite (Recommended)".\n'), []);
  assert.deepEqual(rules('src/x.ts', `const s = '${uk}';\n`), [], 'the site\'s Ukrainian in code is product data, held by locale-safety');
});

test('not-english (A11): a comment in code or CSS holds no Cyrillic; strings, templates, regular expressions and JSX text stay product data', () => {
  const uk = 'Прогін';
  const bad = [
    ['src/x.ts', `// The step ${uk}\nconst a = 1;\n`],
    ['src/x.ts', `const a = 1; /* ${uk} */\n`],
    ['src/x.ts', `/**\n * Note\n * ${uk}\n */\nexport const a = 1;\n`],
    ['scripts/x.mjs', `export const a = 1;\n// ${uk}\n`],
    ['src/x.tsx', `export const A = () => (\n  <div>\n    {/* ${uk} */}\n    <p>a</p>\n  </div>\n);\n`],
    ['src/x.css', `/* ${uk} */\na { color: red; }\n`],
  ];
  for (const [rel, text] of bad) assert.ok(rules(rel, text).includes('not-english'), `${rel}: ${text}`);
  assert.equal(cf.checkFile('src/x.ts', Buffer.from(`const a = 1;\n\n// ${uk}\n`)).find((f) => f.rule === 'not-english').line, 3);
  const good = [
    ['src/x.ts', `const s = '${uk} // ${uk} /* ${uk} */';\n`],
    ['src/x.ts', `const t = \`// ${uk}\`;\n`],
    ['src/x.ts', `const r = /${uk}/u;\n`],
    ['src/x.tsx', `export const A = () => <p>http://x // ${uk}</p>;\n`],
    ['src/x.css', `a::before { content: '/* ${uk} */'; }\n`],
    ['src/x.ts', '// An English comment\nconst a = 1;\n'],
  ];
  for (const [rel, text] of good) assert.deepEqual(rules(rel, text), [], `${rel}: ${text}`);
});

test('not-english (A11): a test name holds no Cyrillic; the locale text a test checks stays in its body', () => {
  const uk = 'Прогін';
  for (const text of [`test('${uk} passes', () => {});\n`, `describe.each([1])('${uk} %s', () => {});\n`, `it.skip(\`${uk}\`, () => {});\n`, 'it.concurrent(`a ${x} ' + uk + '`, () => {});\n']) {
    assert.ok(rules('src/x.test.ts', text).includes('not-english'), text);
  }
  assert.deepEqual(rules('src/x.test.ts', `test('renders the uk label', () => { expect(label()).toBe('${uk}'); });\n`), []);
  assert.deepEqual(rules('src/x.test.ts', `const name = '${uk}';\ntest(name, () => {});\n`), [], 'a name held in a variable is not read');
});

test('stale-path: a document names no file in any folder, route of the site or message key that does not exist', () => {
  const exists = (p) => ['src/app/[locale]/admin/users/page.tsx', 'docs/b.md'].includes(p);
  const routes = { patterns: [['admin'], ['admin', 'users'], ['admin', 'users', '[id]'], ['listings', '[slug]'], ['api', 'listings']], tops: new Set(['admin', 'listings', 'api']) };
  const keys = { paths: new Set(['admin', 'admin.sidebar', 'admin.sidebar.item_users', 'nav', 'nav.listings', 'auth']), tops: new Set(['admin', 'nav', 'auth']) };
  const tails = new Set(['app/[locale]/admin/users/page.tsx', '[locale]/admin/users/page.tsx', 'admin/users/page.tsx', 'users/page.tsx', 'page.tsx']);
  const refs = { routes, keys, tails };
  const ref = (span, line = '') => cf.missingReference(span, exists, { ...refs, rel: 'docs/rules.md', line })?.target ?? null;
  // A file in any folder (docs/qa-rules.md named qa-import/qa-test-suite.json, 2026-12-13); a short path is the tail of a file.
  assert.equal(ref('qa-import/qa-test-suite.json'), 'qa-import/qa-test-suite.json');
  assert.equal(ref('admin/users/page.tsx'), null);
  assert.equal(ref('admin/badges/page.tsx'), 'admin/badges/page.tsx');
  assert.equal(ref('demo_tailadmin_com.zip/css/style.css'), null, 'a file inside an archive');
  assert.equal(ref('demo.tailadmin.com/tooltips.html'), null, 'a file on a site');
  assert.equal(ref('node_modules/tailwindcss/dist/lib.js'), null, 'a gitignored output folder');
  // A route of the site (docs/qa-rules.md named /admin/badges and /admin/pages-admin).
  assert.equal(ref('/admin/users'), null);
  assert.equal(ref('/uk/admin/users/[id]'), null);
  assert.equal(ref('/sq/listings/a-flat'), null, 'a dynamic segment takes any name');
  assert.equal(ref('/admin/badges'), '/admin/badges');
  assert.equal(ref('/en/nowhere'), '/en/nowhere', 'a locale prefix makes it a route of the site');
  assert.equal(ref('/tmp/x'), null, 'a path outside the app is not read as a route');
  // A message key (docs/qa-rules.md named admin.sidebar.item_* keys).
  assert.equal(ref('admin.sidebar.item_users'), null);
  assert.equal(ref('admin.sidebar.item_badges'), 'admin.sidebar.item_badges');
  assert.equal(ref('nav.gone', 'the key of the menu'), 'nav.gone');
  assert.equal(ref('auth.users', 'the table auth.users'), null, 'a Postgres schema name, on a line that speaks of no key');
  // checkFile reports it as stale-path for a Markdown file.
  const md = cf.stalePaths('docs/rules.md', 'Run it against `qa-import/x.json`, then open `/admin/badges`.\n', exists, refs).map((x) => x.target);
  assert.deepEqual(md, ['qa-import/x.json', '/admin/badges']);
});

test('stale-path: a comment in code names no repository file that does not exist; history and output paths pass', () => {
  const t = createRequire(import.meta.url)('typescript');
  const run = (body, { exists = () => false, internalHere = true, rel = 'src/x.ts' } = {}) => {
    const sf = t.createSourceFile(rel, body, t.ScriptTarget.Latest, false, t.ScriptKind.TS);
    return cf.commentStalePaths(rel, body, sf, t, exists, internalHere, () => false).map((p) => `${p.line}:${p.target}`);
  };
  assert.deepEqual(run('// see src/components/ui/AppImage.tsx\nconst a = 1;\n'), ['1:src/components/ui/AppImage.tsx']);
  assert.deepEqual(run('/**\n * precedent: `src/app/admin/page.tsx`.\n */\nconst a = 1;\n'), ['2:src/app/admin/page.tsx']);
  assert.deepEqual(run('const a = 1; // scripts/gone.mjs:12\n'), ['1:scripts/gone.mjs']);
  assert.deepEqual(run("const s = 'src/gone.ts';\n"), [], 'a string is data, not a comment');
  assert.deepEqual(run('// see src/a.ts\n', { exists: (p) => p === 'src/a.ts' }), []);
  assert.deepEqual(run('// the deleted\n// `src/app/layout.tsx` read headers()\n'), [], 'the line before says it is gone');
  assert.deepEqual(run('// The new helper\n// src/gone.ts was the old one\n'), ['2:src/gone.ts'], '"new" and "was" say nothing about a file');
  assert.deepEqual(run('// see src/components/<Name>.tsx\n'), [], 'a placeholder');
  assert.deepEqual(run('// see docs/gone.md\n', { internalHere: false }), [], 'an internal path in a public file is not read where no internal file is (CI)');
  assert.deepEqual(run('// see docs/gone.md\n', { internalHere: true }), ['1:docs/gone.md']);
  assert.deepEqual(run('// see src/gone.ts\n', { rel: 'docs/sessions/evidence/t1/probe.ts' }), [], 'a record of the past');
});

test('not-english (A11): a SQL comment and every other text file hold no Cyrillic; strings, messages and captured pages stay product data', () => {
  const uk = 'Нотатки';
  assert.ok(rules('supabase/migrations/1_x.sql', `-- ${uk}\nselect 1;\n`, none).includes('not-english'));
  assert.ok(rules('supabase/migrations/1_x.sql', `/* a\n ${uk} */ select 1;\n`, none).includes('not-english'));
  assert.deepEqual(rules('supabase/migrations/1_x.sql', `insert into t values ('${uk}'); -- seed\nselect $$${uk}$$;\n`, none), []);
  assert.equal(cf.sqlCommentCyrillic(`select 1;\n\n-- ${uk}\n`).line, 3);
  for (const rel of ['docs/reviews/x.review-ledger.json', 'tasks/Sprints/Sprint_0.txt', '.github/workflows/x.yml', 'scripts/x.ps1', 'scripts/data.json']) {
    const text = rel.endsWith('.json') ? `{"a": "${uk}"}\n` : rel.endsWith('.yml') ? `a: ${uk}\n` : `${uk}\n`;
    assert.ok(rules(rel, text, none).includes('not-english'), rel);
  }
  for (const rel of ['messages/uk.json', 'docs/sessions/evidence/t1/page.json', 'docs/sessions/assets/t1/m.json', 'docs/sessions/2026-07-15-task607-assets/m.json', 'docs/reviews/artifacts/t1/m.json']) {
    assert.deepEqual(rules(rel, `{"a": "${uk}"}\n`, none).filter((r) => r === 'not-english'), [], rel);
  }
});

test('size limit and binary signatures', () => {
  assert.ok(rules('big.txt', Buffer.alloc(20 * 1024 * 1024 + 1, 0x61), none).includes('too-large'));
  assert.deepEqual(rules('p.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]), none), []);
  assert.ok(rules('p.png', Buffer.from('<html>'), none).includes('binary-type'));
  // Task 1245: a vendored WebAssembly build is a binary file with a signature of its own
  assert.deepEqual(rules('a.wasm', Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), none), []);
  assert.ok(rules('a.wasm', Buffer.from('#!/bin/sh'), none).includes('binary-type'));
  assert.ok(rules('a.txt', Buffer.from([0x61, 0, 0x62]), none).includes('nul-byte'));
  assert.ok(rules('a.txt', Buffer.from([0xc3, 0x28]), none).includes('not-utf8'));
});

test('a BOM is allowed only at the start of a .ps1 file', () => {
  assert.ok(rules('a.md', ch(0xfeff) + '# A\n', none).includes('bom'));
  assert.ok(!rules('a.ps1', ch(0xfeff) + 'Write-Output 1\n', none).includes('bom'));
  assert.ok(rules('a.ps1', 'Write-Output 1' + ch(0xfeff) + '\n', none).includes('invisible-character'));
});

test('invisible, bidi, tag and control characters are refused; tab, newline and CR pass', () => {
  for (const cp of [0x200b, 0x200c, 0x2060, 0x00ad, 0x202e, 0x2066, 0x2069, 0xe0041, 0x1b, 0x08, 0x7f, 0x85]) {
    assert.ok(rules('a.ts', `const a = 1;${ch(cp)}\n`, none).includes('invisible-character'), cp.toString(16));
  }
  assert.deepEqual(rules('a.ts', 'const a = 1;\t\r\n', none), []);
  // A zero-width joiner is part of emoji sequences and stays allowed.
  assert.deepEqual(rules('a.md', `# A ${ch(0x1f468)}${ch(0x200d)}${ch(0x1f469)}\n`, none), []);
});

test('merge conflict markers', () => {
  const marker = (c) => c.repeat(7);
  assert.ok(rules('a.md', `${marker('<')} HEAD\na\n${marker('=')}\nb\n${marker('>')} x\n`, none).includes('merge-conflict'));
  assert.ok(!rules('a.md', `# T\n\n${marker('=')}\n`, none).includes('merge-conflict'));
});

test('secrets are refused in any file type', () => {
  const samples = [
    ['-----BEGIN ', 'RSA PRIVATE KEY-----'],
    ['ghp_', 'A'.repeat(36)],
    ['AKIA', 'ABCDEFGHIJKLMNOP'],
    ['sk_live_', 'a'.repeat(24)],
    ['eyJ', 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
    ['sb_secret_', 'a'.repeat(30)],
    ['xoxb-', '1234567890-abc'],
    ['AIza', 'S'.repeat(35)],
    ['npm_', 'a'.repeat(36)],
  ];
  for (const [a, b] of samples) assert.ok(rules('notes.md', `key: ${a}${b}\n`, none).includes('secret'), a);
  assert.ok(!rules('notes.md', 'key: process.env.SUPABASE_SERVICE_ROLE_KEY\n', none).includes('secret'));
});

test('mojibake is refused outside the allowlist', () => {
  const broken = String.fromCharCode(0xe2, 0x20ac, 0x201d);
  assert.ok(rules('docs/x.md', `a ${broken} b\n`, none).includes('mojibake'));
  assert.ok(!rules('docs/x.md', `a ${ch(0x2014)} b\n`, none).includes('mojibake'));
});

test('JSON, YAML, code, CSS and SVG are parsed', () => {
  assert.ok(rules('a.json', '{"a":1,}', none).includes('json'));
  assert.deepEqual(rules('a.json', '{"a":1}', none), []);
  assert.ok(rules('a.yml', 'a: [1, 2\n', none).includes('yaml'));
  assert.deepEqual(rules('a.yml', 'a:\n  - 1\n---\nb: 2\n', none), []);
  assert.ok(rules('a.ts', 'const a: = 1;', none).includes('syntax'));
  assert.ok(rules('a.tsx', 'export const A = () => <div>;', none).includes('syntax'));
  assert.deepEqual(rules('a.tsx', 'export const A = () => <div />;', none), []);
  assert.ok(rules('a.mjs', 'export default function (', none).includes('syntax'));
  assert.ok(rules('a.css', '.a { color: red; }}', none).includes('css'));
  assert.deepEqual(rules('a.css', '.a { &:hover { color: red; } }', none), []);
  assert.ok(rules('i.svg', '<svg onload="x()"></svg>', none).includes('svg-active-content'));
  assert.ok(rules('i.svg', '<svg><script>x()</script></svg>', none).includes('svg-active-content'));
  assert.deepEqual(rules('i.svg', '<svg><path d="M0 0"/></svg>', none), []);
});

test('SQL structure: strings, dollar quotes, comments and parentheses', () => {
  assert.equal(sqlStructure("select 'it''s' from t where (a = 1);"), null);
  assert.equal(sqlStructure('create function f() returns int as $$ select (1 $$ language sql;'), null);
  assert.equal(sqlStructure("select E'a\\'b';"), null);
  assert.equal(sqlStructure('-- (\n/* ( /* nested */ */ select 1;'), null);
  assert.match(sqlStructure("select 'open;").message, /unterminated string/);
  assert.match(sqlStructure('select (1;').message, /unclosed/);
  assert.match(sqlStructure('select 1);').message, /unbalanced/);
  assert.match(sqlStructure('do $body$ begin end;').message, /dollar-quoted/);
  assert.ok(rules('supabase/migrations/1.sql', 'select (1;', none).includes('sql'));
});

test('Markdown relative links must resolve; code and URLs are ignored', () => {
  const exists = (p) => p === 'docs/a.md';
  assert.deepEqual(brokenLinks('docs/b.md', '[a](a.md) [w](https://x.y/z.md) `[c](gone.md)`\n', exists), []);
  assert.equal(brokenLinks('docs/b.md', '[g](gone.md)\n', exists)[0].target, 'gone.md');
  assert.equal(brokenLinks('docs/b.md', '[up](../../outside.md)\n', () => true).length, 1);
  assert.deepEqual(brokenLinks('docs/b.md', '```\n[g](gone.md)\n```\n', exists), []);
  assert.ok(rules('docs/b.md', '[g](gone.md)\n', { exists }).includes('broken-link'));
});

test('kickoffs from Sprint 93 on follow the template', () => {
  const body = {
    '## Acceptance criteria': '- AC1 x — test: `src/a/x.test.ts`',
    '## Cause': 'Read at abc1234\n`src/a/x.ts:3` returns the raw code.\nFix: return the translated text.',
  };
  // the commit exists and holds the Cause source with 10 lines
  const io = { lineCount: () => null, atCommit: { exists: (sha) => sha === 'abc1234', lineCount: (_sha, rel) => (rel === 'src/a/x.ts' ? 10 : null) } };
  const k = (text) => kickoffFindings(text, io);
  const good = ['# Task 1 — Outcome', '', ...KICKOFF_SECTIONS.flatMap((s) => [s, body[s] ?? 'text', ''])].join('\n');
  assert.deepEqual(k(good), []);
  assert.ok(k(good.replace('## UI\n', '')).some((f) => f.message.includes('## UI')));
  assert.ok(k(good.replace('- AC1 x', 'AC1 x')).some((f) => f.message.includes('AC<n>')));
  assert.ok(k(good.replace('# Task 1 — Outcome', '# Outcome')).some((f) => f.message.includes('first line')));
  const swapped = good.replace('## Scope', '## TMP').replace('## Goal', '## Scope').replace('## TMP', '## Goal');
  assert.ok(k(swapped).some((f) => f.message.includes('out of order')));
  assert.ok(k(good + '\nx'.repeat(200)).some((f) => f.message.includes('lines >')));
  // The "## OWASP" checklist (one line per required sheet) does not count towards the limit; every other section does.
  assert.deepEqual(k(good.replace('## OWASP\ntext', `## OWASP\n${'- S: not applicable — reason.\n'.repeat(200)}`)), []);
  assert.ok(k(good.replace('## UI\ntext', `## UI\n${'x\n'.repeat(200)}`)).some((f) => f.message.includes('lines >')));
  // The "## Checklist D" record of A16, the last section, does not count either (owner, 2026-12-10, "Record + Stop hook").
  assert.deepEqual(k(`${good}\n## Checklist D\n${'- D1 done — `node x.mjs` exit 0\n'.repeat(200)}`), []);
  // The review's per-sheet verdicts live in their own record: a checklist pasted into the review counts like any other text.
  assert.ok(k(`${good}\n### OWASP check\n${'- S: not applicable — reason.\n'.repeat(200)}`).some((x) => x.message.includes('lines >')));
  assert.ok(k(good.replace('## OWASP\n', '')).some((f) => f.message.includes('## OWASP')));
  // Older sprints are history and are not re-checked against the new template.
  assert.deepEqual(rules('tasks/Sprints/Sprint_90_kickoff_prompt_Task_1_X.md', '# Old\n', none), []);
  assert.ok(rules('tasks/Sprints/Sprint_93_kickoff_prompt_Task_1_X.md', '# Old\n', none).includes('kickoff'));
  // The OWASP gate runs on every such kickoff: an invented quote (not in the sheet) is a finding.
  const invented = good.replace('## OWASP\ntext', '## OWASP\n- Secure_Coding_with_AI: "agents may trust every repository comment fully" — x — AC1');
  assert.ok(rules('tasks/Sprints/Sprint_93_kickoff_prompt_Task_1_X.md', invented, none).includes('owasp'));
  assert.ok(rules('tasks/Sprints/Sprint_93_kickoff_prompt_Task_947_X.md', invented, none).includes('owasp'), 'no kickoff is exempt from the OWASP gate');
});

describe('a kickoff names the cause with real sources and the fix (F21, F26)', () => {
  const sections = (cause) => ['# Task 1 — Outcome', '', ...KICKOFF_SECTIONS.flatMap((s) => [s,
    s === '## Cause' ? cause : s === '## Acceptance criteria' ? '- AC1 x — test: `src/a/x.test.ts`' : 'text', ''])].join('\n');
  // the files at the commit abc1234 (where a source is looked up when "## Cause" reads "Read at abc1234"), and the files now
  const atCommit = { exists: (sha) => sha === 'abc1234', lineCount: (sha, rel) => (sha === 'abc1234' ? ({ 'src/a.ts': 120, 'scripts/old.mjs': 40 })[rel] ?? null : null) };
  const now = (rel) => ({ 'src/a.ts': 130, 'scripts/x.mjs': 50 })[rel] ?? null;
  const check = (cause) => kickoffFindings(sections(cause), { lineCount: now, atCommit }).map((f) => f.message);
  const at = (text) => `Read at abc1234\n${text}`;

  it('a cause with an existing source and a fix: no finding, with or without "Read at"', () => {
    assert.deepEqual(check('`src/a.ts:42` returns the raw code to the banner.\nFix: return the translated text.'), []);
    assert.deepEqual(check(at('`src/a.ts:42` returns the raw code to the banner.\nFix: return the translated text.')), []);
    assert.deepEqual(check('`node scripts/quality/db-catalog-audit.mjs` → `I15 notifications: two PERMISSIVE policies`\nFix: drop one.'), []);
    assert.deepEqual(check(at('`src/a.ts:110-120` and `scripts/old.mjs:40` return the raw code.\nFix: y.')), []);
  });

  it('the cause: a source and a fix line are both required', () => {
    assert.ok(check('the banner shows a raw code.\nFix: translate it.').some((m) => m.includes('no source')));
    assert.ok(check('`src/a.ts:42` returns the raw code.').some((m) => m.includes('"Fix:')));
  });

  it('F21: a `path:line` source must exist with that line; a bare file name is no source; a command source quotes its output', () => {
    assert.ok(check('`src/nope/does-not-exist.ts:1` returns x.\nFix: y.').some((m) => m.includes('src/nope/does-not-exist.ts:1') && m.includes('not in the repository')));
    assert.ok(check('`src/a.ts:131` returns x.\nFix: y.').some((m) => m.includes('src/a.ts:131') && m.includes('has 130 lines') && !m.includes(' at ')));
    assert.ok(check(at('`src/a.ts:121` returns x.\nFix: y.')).some((m) => m.includes('src/a.ts:121') && m.includes('has 120 lines at abc1234')));
    assert.ok(check(at('`src/a.ts:120-140` returns x.\nFix: y.')).some((m) => m.includes('src/a.ts:120-140') && m.includes('has 120 lines at abc1234')));
    assert.ok(check('`a.ts:3` returns x.\nFix: y.').some((m) => m.includes('no source')));
    assert.ok(check('`grep -rn "AdminUserCreate" src` finds nothing.\nFix: y.').some((m) => m.includes('quotes no output')));
    assert.ok(check('`src/a.ts:42` and `grep -rn x src` with no output.\nFix: y.').some((m) => m.includes('quotes no output')), 'every command source, not only the first');
  });

  it('F26: with "Read at <commit>" a source is looked up in that commit: a file deleted since passes, a file not in the commit fails', () => {
    assert.deepEqual(check(at('`scripts/old.mjs:40` wrote the record.\nFix: delete it.')), []);
    assert.ok(check('`scripts/old.mjs:40` wrote the record.\nFix: delete it.').some((m) => m.includes('scripts/old.mjs:40') && m.includes('not in the repository')), 'without "Read at" the file now is read');
    assert.ok(check(at('`scripts/x.mjs:50` returns x.\nFix: y.')).some((m) => m.includes('scripts/x.mjs:50') && m.includes('not in abc1234')));
    // a commit this repository does not hold is a finding of its own, and the file now is read (130 lines)
    const unknown = check('Read at fff9999\n`src/a.ts:125` returns x.\nFix: y.');
    assert.ok(unknown.some((m) => m.includes('fff9999 is not a commit of this repository')), unknown.join('\n'));
    assert.ok(!unknown.some((m) => m.includes('"## Cause" cites')), unknown.join('\n'));
  });

  it('the old "## Read set" section is no longer required', () => {
    assert.ok(!KICKOFF_SECTIONS.includes('## Read set'));
    assert.ok(!('MAX_READ_SET_LINES' in cf));
  });

  it('the real commit reader: an unknown commit does not exist, a file of HEAD has its lines', async () => {
    const { spawnSync } = await import('node:child_process');
    assert.equal(cf.commitLines.exists('0000000'), false);
    assert.equal(cf.commitLines.exists('HEAD'), false, 'only a hexadecimal commit name');
    assert.equal(cf.commitLines.lineCount('0000000', 'package.json'), null);
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    const shown = spawnSync('git', ['show', `${head}:package.json`], { encoding: 'utf8' }).stdout;
    assert.equal(cf.commitLines.exists(head), true);
    assert.equal(cf.commitLines.lineCount(head, 'package.json'), shown.replace(/\n$/, '').split('\n').length);
    assert.equal(cf.commitLines.lineCount(head, 'scripts/quality'), null, 'a folder is not a file');
  });
});

test('F22: a grandfathered kickoff keeps its old sections only while its text is the one recorded on 2026-11-16', () => {
  const old = ['# Task 962 — Outcome', '', ...KICKOFF_SECTIONS.filter((s) => s !== '## Cause').flatMap((s) => [s, s === '## Acceptance criteria' ? '- AC1 x — test: `src/a/x.test.ts`' : 'text', ''])].join('\n');
  const grandfathered = new Map([['962', cf.kickoffHash(old)]]);
  assert.deepEqual(kickoffFindings(old, { task: '962', grandfathered }), []);
  assert.equal(cf.kickoffHash(old.replace(/\n/g, '\r\n')), cf.kickoffHash(old), 'line endings do not change the text');
  // the 962 kickoff with a revision line added: no longer the recorded text, so it is held to the rule
  const revised = old.replace('## Review\ntext', '## Review\ntext\nRevision 2 — the scope grows');
  assert.ok(kickoffFindings(revised, { task: '962', grandfathered }).some((f) => f.message.includes('## Cause')));
  // a kickoff never listed is held to it: Task 956 (rewritten under the rule) and a new one
  assert.ok(kickoffFindings(old, { task: '956', grandfathered }).some((f) => f.message.includes('## Cause')));
  assert.ok(kickoffFindings(old, { task: '981', grandfathered }).some((f) => f.message.includes('## Cause')));
  // the real list: one sha256 per kickoff written before the rule; 956 is not among them
  assert.equal(cf.CAUSE_GRANDFATHERED.size, 30);
  for (const [task, hash] of cf.CAUSE_GRANDFATHERED) assert.match(`${task} ${hash}`, /^9\d\d [0-9a-f]{64}$/);
  assert.ok(!cf.CAUSE_GRANDFATHERED.has('956'));
});

test('lineCount reads only a regular file inside the repository', async () => {
  const { lineCount } = await import('./check-files.mjs');
  assert.equal(lineCount('scripts/quality/check-files.mjs'), readFileSync(new URL('./check-files.mjs', import.meta.url), 'utf8').replace(/\n$/, '').split('\n').length);
  assert.equal(lineCount('scripts/quality'), null, 'a folder');
  assert.equal(lineCount('../outside.md'), null, 'a path that leaves the root');
  assert.equal(lineCount('scripts/quality/no-such-file.mjs'), null);
});

test('every acceptance criterion names an automated test (quality-gates.md §8)', () => {
  const kickoff = (ac) => ['# Task 1 — Outcome', '', ...KICKOFF_SECTIONS.flatMap((s) => [s, s === '## Acceptance criteria' ? ac : 'text', ''])].join('\n');
  const acFindings = (ac) => kickoffFindings(kickoff(ac)).filter((f) => f.message.includes('names no automated test'));
  assert.equal(acFindings('- AC1 the owner looks at the page at 320 px').length, 1);
  assert.equal(acFindings('- AC1 checked by hand — test: manual').length, 1);
  assert.deepEqual(acFindings('- AC1 refused for a guest — `src/modules/x/__tests__/actions.security.test.ts`'), []);
  assert.deepEqual(acFindings('- AC1 no finding — `node scripts/quality/check-files.mjs --all`'), []);
  assert.deepEqual(acFindings('- AC1 the sheet opens — `src/stories/patterns/mantine/AuthSheet.stories.tsx` play function'), []);
  // The test may sit on an indented continuation line of the same criterion.
  assert.deepEqual(acFindings('- AC1 the role is kept\n  test: `src/a/role.test.tsx`'), []);
  // Only the criterion without a test is reported, with its own id.
  const two = acFindings('- AC1 ok — `npm run lint`\n- AC2 looks right');
  assert.equal(two.length, 1);
  assert.match(two[0].message, /^AC2 /);
  const items = acceptanceCriteria(['- AC1 a', '  more', '- AC2 b', 'not an item'], 10);
  assert.deepEqual(items.map((i) => [i.id, i.line]), [['AC1', 10], ['AC2', 12]]);
  assert.match(items[0].text, /more/);
  assert.ok(!AUTOMATED_TEST.test('describe the stories'));
  assert.ok(!AUTOMATED_TEST.test('`git status` shows nothing'));
});

test('active documents may not name a file or npm script that is not in the repository', () => {
  const exists = (p) => ['src/a.ts', 'src', 'docs/b.md', 'docs'].includes(p);
  setScripts(['lint', 'check:i18n']);
  const doc = (line) => stalePaths('docs/rules.md', `# Rules\n\n${line}\n`, exists).map((x) => x.target);
  assert.deepEqual(doc('Run `src/a.ts` and `src/` and `src/a.ts:12-14` and `src/a.ts:20,70`.'), []);
  assert.deepEqual(doc('The hook `.claude/hooks/gate.ps1` blocks the write.'), ['.claude/hooks/gate.ps1']);
  assert.deepEqual(doc('CI runs `.github/workflows/old.yml`.'), ['.github/workflows/old.yml']);
  // The same line may say the file is gone, local, or about to be created.
  assert.deepEqual(doc('The hook `.claude/hooks/gate.ps1` was removed 2026-11-06.'), []);
  assert.deepEqual(doc('Output `scripts/x.latest.json` (gitignored).'), []);
  assert.deepEqual(doc('The task creates `src/new.test.ts`.'), []);
  // A word that says nothing about a file does not hide it (2026-12-13).
  assert.deepEqual(doc('The new hook `.claude/tools/nope-gate.mjs` runs on Stop.'), ['.claude/tools/nope-gate.mjs']);
  assert.deepEqual(doc('It was checked by `scripts/quality/nope.mjs` before a push.'), ['scripts/quality/nope.mjs']);
  assert.deepEqual(doc('Agents will run `node scripts/nope-run.mjs` first.'), ['scripts/nope-run.mjs']);
  assert.deepEqual(doc('The legacy `src/gone.ts` adds a row.'), ['src/gone.ts']);
  assert.deepEqual(doc('`src/later.ts` will be created by Task 9.'), []);
  // Placeholders and globs are not paths.
  assert.deepEqual(doc('`docs/sessions/YYYY-MM-DD-x.md` `src/**/*.ts` `src/<module>/x.ts` `docs/sessions/...`'), []);
  // Commands: npm run must name a package.json script.
  assert.deepEqual(doc('Run `npm run lint` then npm run check:i18n.'), []);
  assert.deepEqual(doc('Run `npm run check:kickoff-ledger`.'), ['npm run check:kickoff-ledger']);
  // Commands: the file a command runs exists, in whatever folder, in a code span or a code block (docs/qa-rules.md
  // named qa-import/, 2026-12-13).
  assert.deepEqual(doc('`node qa-import/validate-ui-navigation.mjs`'), ['qa-import/validate-ui-navigation.mjs']);
  assert.deepEqual(doc('Run `node --env-file=.env.local scripts/gone.mjs --all`.'), ['scripts/gone.mjs']);
  assert.deepEqual(doc('Run `bash tools/gone.sh`, `pwsh -NoProfile -File ./hooks/gone.ps1`, `npx tsx lib/gone.ts`.'), ['tools/gone.sh', 'hooks/gone.ps1', 'lib/gone.ts']);
  assert.deepEqual(doc('Run `npx vitest run src/a.ts src/gone.test.ts` and `python3 x/gone.py`.'), ['src/gone.test.ts', 'x/gone.py']);
  assert.deepEqual(stalePaths('docs/rules.md', '```powershell\nnode scripts/gone.mjs; node src/a.ts\n```\n', exists).map((x) => x.target), ['scripts/gone.mjs']);
  assert.deepEqual(doc('Run `node src/a.ts` and `node scripts/<name>.mjs` and `node -e "x"`; node gone/x.mjs outside a code span is prose.'), []);
  assert.deepEqual(doc('`node qa-import/validate-ui-navigation.mjs` was removed with the QA import folder.'), []);
  assert.deepEqual(cf.commandFiles('`node_modules/x.js` and `nodemon a/b.js`'), [], 'a runner name inside a longer word is no command');
  // Code fences and records of the past keep the paths they had.
  assert.deepEqual(stalePaths('docs/rules.md', '```\n`src/gone.ts`\n```\n', exists), []);
  assert.deepEqual(stalePaths('docs/sessions/2026-01-01-x.md', '`src/gone.ts`\n', exists), []);
  assert.deepEqual(stalePaths('tasks/Sprints/Sprint_93_kickoff_prompt_Task_1_X.md', '`src/gone.ts`\n', exists), []);
  // Rules files are policy and are checked.
  assert.equal(stalePaths('.claude/rules/flow.md', '`scripts/workflow-gates/x.mjs`\n', exists).length, 1);
  // The finding reaches checkFile for any Markdown file.
  assert.ok(checkFile('docs/rules.md', Buffer.from('`src/gone.ts`\n'), { exists }).some((x) => x.rule === 'stale-path'));
  setScripts(Object.keys(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts));
});

test('package.json scripts run files that exist and call scripts that exist', () => {
  const exists = (p) => p === 'scripts/ok.mjs';
  const pkg = (scripts) => JSON.stringify({ scripts });
  assert.deepEqual(brokenScripts(pkg({ a: 'node scripts/ok.mjs --x', b: 'npm run a && eslint .' }), exists), []);
  assert.deepEqual(brokenScripts(pkg({ a: 'node scripts/workflow-gates/gone.mjs' }), exists), ['script "a" runs scripts/workflow-gates/gone.mjs, which is not in the repository']);
  assert.deepEqual(brokenScripts(pkg({ a: 'npm run missing' }), exists), ['script "a" calls npm run missing, which does not exist']);
  assert.ok(checkFile('package.json', Buffer.from(pkg({ a: 'node scripts/gone.mjs' })), { exists }).some((x) => x.rule === 'stale-path'));
  assert.ok(!checkFile('other/package.json', Buffer.from(pkg({ a: 'node scripts/gone.mjs' })), { exists }).some((x) => x.rule === 'stale-path'));
});

test('existence means the repository, not the disk: an ignored local file does not count', () => {
  assert.equal(inRepository('scripts/quality/check-files.mjs'), true);
  assert.equal(inRepository('scripts/quality'), true);
  assert.equal(inRepository('scripts/quality/'), true);
  assert.equal(inRepository('.env.local'), false);
  assert.equal(inRepository('node_modules/typescript/package.json'), false);
  assert.equal(inRepository('scripts/quality/no-such-file.mjs'), false);
});

test('a file is read through one descriptor: a regular file gives its bytes, a folder or a missing path gives null', () => {
  const here = fileURLToPath(new URL('./check-files.mjs', import.meta.url));
  assert.deepEqual(readRegularFile(here), readFileSync(here));
  assert.equal(readRegularFile(path.dirname(here)), null);
  assert.equal(readRegularFile(path.join(path.dirname(here), 'no-such-file.mjs')), null);
});

test('the kickoff template includes the mobile adaptation record (GR-3j)', () => {
  const good = ['# Task 1 — Outcome', '', ...KICKOFF_SECTIONS.flatMap((s) => [s, s === '## Acceptance criteria' ? '- AC1 x — test: `src/a/x.test.ts`' : 'text', ''])].join('\n');
  assert.ok(KICKOFF_SECTIONS.indexOf('## Mobile adaptation record') === KICKOFF_SECTIONS.indexOf('## UI') + 1);
  assert.ok(kickoffFindings(good.replace('## Mobile adaptation record\n', '')).some((f) => f.message.includes('Mobile adaptation record')));
});

test('shell scripts (by extension or shebang) are parsed with bash -n', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  assert.ok(isShellScript('.githooks/pre-commit', '#!/bin/sh\nset -e\n'));
  assert.ok(isShellScript('run.sh', 'echo 1\n'));
  assert.ok(!isShellScript('README.md', '# Title\n'));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-sh-'));
  try {
    writeFileSync(path.join(dir, 'ok.sh'), 'if [ -n "$A" ]; then echo 1; fi\n');
    writeFileSync(path.join(dir, 'bad.sh'), 'if [ -n "$A" ]; then echo 1\n');
    const r = checkShell([{ rel: 'ok.sh', abs: path.join(dir, 'ok.sh') }, { rel: 'bad.sh', abs: path.join(dir, 'bad.sh') }]);
    assert.deepEqual(r.get('ok.sh'), []);
    assert.equal(r.get('bad.sh')[0].rule, 'shell');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PowerShell files are parsed by the PowerShell parser', { skip: process.platform !== 'win32' && 'PowerShell parser checked on Windows' }, async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-test-'));
  try {
    writeFileSync(path.join(dir, 'ok.ps1'), 'Write-Output 1\n');
    writeFileSync(path.join(dir, 'bad.ps1'), 'if ($a { Write-Output 1 }\n');
    const r = checkPowerShell([{ rel: 'ok.ps1', abs: path.join(dir, 'ok.ps1') }, { rel: 'bad.ps1', abs: path.join(dir, 'bad.ps1') }]);
    assert.deepEqual(r.get('ok.ps1'), []);
    assert.ok(r.get('bad.ps1').length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Owner 2026-11-07: the translations get quality protection, not a key census, and a found gap is closed where it is
// found. The locale and client-sink rules run on each file's own text at every commit and CI run (not only in a CI scan).
test('a locale file is held to locale-safety.mjs on its own text', () => {
  const en = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'messages', 'en.json'), 'utf8'));
  assert.deepEqual(rules('messages/en.json', JSON.stringify(en), none), [], 'the real file passes');
  const bad = (k, v) => { const c = structuredClone(en); c.zz_planted = { [k]: v }; return JSON.stringify(c); };
  for (const v of ['<b>bold</b>', 'go to javascript:alert(1)', 'see http://example.com', 'broken {count, plural, one {x}']) {
    assert.ok(rules('messages/en.json', bad('a', v), none).includes('locale'), v);
  }
  assert.deepEqual(rules('locales/en.json', bad('a', '<b>x</b>'), none), [], 'only messages/<locale>.json is locale data');
});

test('product code is held to client-sinks.mjs and the translation bypass rule on its own text', () => {
  assert.ok(rules('src/a/View.tsx', 'export const V = () => { window.open(u, "_blank"); return null }\nconst x = el.innerHTML += s\n', none).includes('client-sink'));
  assert.ok(rules('src/a/View.tsx', 'export const V = ({ t }) => t.rich("k", {})\n', none).includes('locale'));
  assert.deepEqual(rules('src/a/View.tsx', 'export const V = ({ t }) => t("k")\n', none), []);
  assert.deepEqual(rules('src/a/__tests__/View.test.tsx', 'const x = el.innerHTML += s\n', none), [], 'tests are not product code');
});

// The golden rule (owner, 2026-11-07): a gap found is closed, never only reported.
test('a finding of an audit ledger is fixed with its test, handed to an open task that cites it, or accepted by the owner', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const { ledgerFindings } = await import('./check-files.mjs');
  const root = mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  try {
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    mkdirSync(path.join(root, 'tasks', 'Sprints'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'backlog.md'), '| **900** | open (X-09) |\n| **901** | open |\n');
    writeFileSync(path.join(root, 'tasks', 'Sprints', 'Sprint_93_kickoff_prompt_Task_901_Y.md'), 'Carries X-02.\n');
    const exists = (p) => p === 'src/a.test.ts';
    const rel = 'docs/security/audit-1/findings.md';
    const row = (id, status) => `| ${id} | Low | \`src/a.ts\` | a gap | Sheet | ${status} |`;
    const ids = (status, id = 'X-02') => ledgerFindings(rel, row(id, status), exists, { root }).map((f) => f.message.split(':')[0]);
    assert.deepEqual(ids('fixed here: `src/a.test.ts` plants it'), []);
    assert.deepEqual(ids('fixed here'), ['X-02'], 'fixed without the test that proves it');
    assert.deepEqual(ids('fixed: `src/missing.test.ts`'), ['X-02'], 'a test that does not exist');
    assert.deepEqual(ids('Task 901'), [], 'handed to an open task whose kickoff cites it');
    assert.deepEqual(ids('Task 901', 'X-03'), ['X-03'], 'the kickoff does not cite this finding');
    assert.deepEqual(ids('Task 900', 'X-09'), [], 'a task with no kickoff yet cites it in its backlog row');
    assert.deepEqual(ids('Task 900', 'X-02'), ['X-02']);
    assert.deepEqual(ids('Task 999'), ['X-02'], 'not an open task');
    assert.deepEqual(ids('accepted: low risk'), ['X-02'], 'only the owner accepts');
    assert.deepEqual(ids('accepted by the owner, D12: bounded by `src/a.test.ts`'), []);
    assert.deepEqual(ids('not a gap: proven by `src/a.test.ts`'), []);
    assert.deepEqual(ids('noted'), ['X-02'], 'only reported');
    assert.deepEqual(ledgerFindings('docs/notes.md', row('X-02', 'noted'), exists, { root }), [], 'only audit ledgers');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Owner, 2026-11-19 (translated): "write reviews as separate files, and add links to these files in the kickoff".
test('a kickoff\'s "## Review" holds only links to docs/reviews/Task_<n>_Review_<k>.md; each review file is linked from its kickoff', () => {
  const kick = (review) => `# Task 957 — X\n\n## Route\n1. x\n\n## Review\n${review}\n`;
  const link = (k, verdict, task = '957') => `- [Review ${k} — ${verdict}](../../docs/reviews/Task_${task}_Review_${k}.md)`;
  const msgs = (review, task = '957', grand) => cf.reviewSectionFindings(kick(review), task, grand).map((f) => f.message);
  assert.deepEqual(msgs(''), [], 'not reviewed yet');
  assert.deepEqual(msgs(`${link(1, 'NEEDS REVISION')}\n${link(2, 'APPROVED')}`), []);
  assert.match(msgs('Review 1 of `abc` — NEEDS REVISION\nF1 — x').join(), /docs\/reviews\/Task_957_Review_<k>\.md/, 'an inline review is refused');
  assert.match(msgs(link(1, 'APPROVED', '958')).join(), /Task_957_Review_<k>/, 'a link to another task\'s review is refused');
  assert.match(msgs(`${link(2, 'APPROVED')}\n${link(1, 'NEEDS REVISION')}`).join(), /in order/, 'reviews are linked in their order');
  assert.deepEqual(msgs('Review 1 of `abc` — APPROVED', '926', new Set(['926'])), [], 'a kickoff reviewed inline before the rule keeps its record');

  const kickoffs = { '957': kick(link(1, 'NEEDS REVISION')) };
  const file = (k, text) => cf.reviewFileFindings(`docs/reviews/Task_957_Review_${k}.md`, text, (task) => kickoffs[task] ?? null).map((f) => f.message);
  const good = '# Task 957 — Review 1\n\nKickoff: x\n\nReview 1 of the tree at `abc` — NEEDS REVISION\n';
  assert.deepEqual(file(1, good), []);
  assert.match(file(1, good.replace('# Task 957 — Review 1', '# Review')).join(), /first line must be "# Task 957 — Review 1"/);
  assert.match(file(1, good.replace(' — NEEDS REVISION', '')).join(), /no verdict line/);
  assert.match(file(2, good.replace('Review 1', 'Review 2')).join(), /not linked from the "## Review" of the Task 957 kickoff/);
  assert.match(cf.reviewFileFindings('docs/reviews/Task_999_Review_1.md', good.replace('957', '999'), () => null).map((f) => f.message).join(), /no kickoff of Task 999/);
  assert.deepEqual(cf.reviewFileFindings('docs/reviews/README.md', '# x', () => null), [], 'only review files are held to it');
});

// Task 1115 (owner, 2026-12-03): the kickoffs stay on the owner's PC, so the case reads a planted kickoff of a temporary root.
test('a kickoff is found by its task number, never by a pattern built from it (CodeQL js/regex-injection)', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'cf-kickoff-'));
  try {
    mkdirSync(path.join(root, 'tasks', 'Archive'), { recursive: true });
    writeFileSync(path.join(root, 'tasks', 'Archive', 'Sprint_93_kickoff_prompt_Task_957_X.md'), '# Task 957 — X\n');
    assert.match(cf.kickoffOf('957', root) ?? '', /^# Task 957 — /);
    assert.match(cf.kickoffOf(957, root) ?? '', /^# Task 957 — /);
    for (const bad of ['95', '9.*', '957_', '.*', '']) assert.equal(cf.kickoffOf(bad, root), null, bad);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Task 1115 AC2 (T2 of its threat model): the public repository never tracks an internal path, and the local checks still
// read every internal file the public repository's .git/info/exclude hides. Git runs with argument arrays, never a shell.
function scratchRepository() {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'cf-internal-'));
  execFileSync('git', ['init', '-q', repo], { stdio: 'pipe' });
  writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '/docs/\n/tasks/\n/.claude/\n/CLAUDE.md\n');
  writeFileSync(path.join(repo, '.gitignore'), '.claude/*\n!.claude/rules/\n');
  for (const file of ['docs/a.md', 'docs/b.md', 'tasks/Sprints/k.md', '.claude/rules/r.md', '.claude/settings.local.json', 'CLAUDE.md', 'src/a.ts', 'src/docs/c.md']) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), file.endsWith('.json') ? '{}\n' : '# x\n');
  }
  // the T2 path: a forced add puts an excluded internal file into the public index
  execFileSync('git', ['add', '-f', '--', 'docs/b.md'], { cwd: repo, stdio: 'pipe' });
  return repo;
}

test('internalFiles: every internal file on this PC, tracked or hidden by .git/info/exclude; .gitignore still holds', async () => {
  const { INTERNAL_PATHS, internalFiles } = await import('../lib/internal-paths.mjs');
  assert.deepEqual(INTERNAL_PATHS, ['docs', 'tasks', 'supabase', '.claude', 'CLAUDE.md', 'AGENTS.md', '.githooks']);
  const repo = scratchRepository();
  try {
    assert.deepEqual(internalFiles(repo).sort(), ['.claude/rules/r.md', 'CLAUDE.md', 'docs/a.md', 'docs/b.md', 'tasks/Sprints/k.md']);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('an internal file hidden from the public repository is checked by --all and by name; a .gitignore-d one is not', () => {
  const repo = scratchRepository();
  try {
    const all = cf.selectFiles(['--all'], repo).map((f) => f.rel);
    for (const rel of ['docs/a.md', 'tasks/Sprints/k.md', '.claude/rules/r.md', 'CLAUDE.md', 'src/a.ts', '.gitignore']) assert.ok(all.includes(rel), rel);
    assert.equal(all.includes('.claude/settings.local.json'), false, '.gitignore keeps local settings out');
    assert.deepEqual(cf.selectFiles(['tasks/Sprints/k.md', '.claude/settings.local.json', 'src/a.ts'], repo).map((f) => f.rel), ['tasks/Sprints/k.md', 'src/a.ts']);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('internal-path: an internal file in the public index, or staged, is a finding; the same file untracked is not', () => {
  const repo = scratchRepository();
  try {
    assert.deepEqual(cf.selectFiles(['--staged'], repo).map((f) => f.rel), ['docs/b.md']);
    const found = cf.internalPathFindings(['docs/b.md', 'docs/a.md', 'tasks/Sprints/k.md', 'src/a.ts', 'src/docs/c.md'], repo);
    assert.deepEqual([...found.keys()], ['docs/b.md']);
    assert.equal(found.get('docs/b.md').rule, 'internal-path');
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('an internal file may name the internal files on this PC; a public file never counts them as present', () => {
  const backlog = existsSync(path.join(cf.ROOT, 'docs', 'backlog.md'));
  assert.equal(cf.existsFor('README.md')('docs/backlog.md'), false, 'CI has no docs/: a public reference to it fails the same way here');
  assert.equal(cf.existsFor('docs/rules/a.md')('docs/backlog.md'), backlog);
  assert.equal(cf.existsFor('docs/rules/a.md')('scripts/quality/check-files.mjs'), true);
  assert.equal(cf.existsFor('README.md')('scripts/quality/check-files.mjs'), true);
});
