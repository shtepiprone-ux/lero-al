#!/usr/bin/env node
// Every file in the repository is checked — owner instruction 2026-11-06: "quality must cover all files in the
// project, without exceptions". Each file gets the universal checks, then the check of its type
// (.claude/rules/quality-gates.md §1 lists them). OWASP basis: Secure Code Review (tools before people), Secure
// Coding with AI §1/§9/§12 (invisible characters, secrets in the tree), Secrets Management (scan at every stage),
// Attack Surface Analysis (leftover logs and backups enlarge the surface), JavaScript and TypeScript Security.
//
// Usage:
//   node scripts/quality/check-files.mjs --all              every tracked and untracked-not-ignored file, and every
//                                                           internal file on this PC (scripts/lib/internal-paths.mjs)
//   node scripts/quality/check-files.mjs --staged           the staged version of every staged file (pre-commit)
//   node scripts/quality/check-files.mjs --changed <base>   files changed since <base>
//   node scripts/quality/check-files.mjs --worktree         modified, staged and untracked-not-ignored files
//   node scripts/quality/check-files.mjs <path> [...]       the named files; paths outside the repository or
//                                                           ignored by Git are skipped, except an internal file
//   node scripts/quality/check-files.mjs --stdin-list       the same, one path per line on standard input
// An internal path (docs, tasks, supabase, .claude, CLAUDE.md, AGENTS.md, .githooks) in the public repository's index
// is a finding in every mode (`internal-path`, Task 1115): the local repository alone records those files.
// Exit 0 = no finding; exit 1 = findings (printed); exit 2 = the checker could not run.

import { readFileSync, readdirSync, existsSync, openSync, fstatSync, closeSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { findMojibake, loadAllowlist, isAllowlisted } from '../check-mojibake.mjs';
import { checkKickoff, checkReview, loadJson, readReviewRecord, REGISTRY, CONTROLS, OWASP_GRANDFATHERED, REVIEW_FILE, REVIEW_LINK, reviewLinks, verdictsOf } from './owasp.mjs';
import { recordProblems } from './source-lines.mjs';
import { scan as sinkScan, PRODUCT as SINK_PRODUCT } from './client-sinks.mjs';
import { check as localeCheck, LOCALES, loadParser } from './locale-safety.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { INTERNAL_PATHS, isInternalPath, internalFiles } from '../lib/internal-paths.mjs';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const MAX_BYTES = 20 * 1024 * 1024;
const MAGIC = {
  '.png': [[0x89, 0x50, 0x4e, 0x47]],
  '.jpg': [[0xff, 0xd8, 0xff]],
  '.jpeg': [[0xff, 0xd8, 0xff]],
  '.gif': [[0x47, 0x49, 0x46, 0x38]],
  '.webp': [[0x52, 0x49, 0x46, 0x46]],
  '.ico': [[0x00, 0x00, 0x01, 0x00]],
  '.woff': [[0x77, 0x4f, 0x46, 0x46]],
  '.woff2': [[0x77, 0x4f, 0x46, 0x32]],
  '.ttf': [[0x00, 0x01, 0x00, 0x00], [0x74, 0x72, 0x75, 0x65]],
  '.otf': [[0x4f, 0x54, 0x54, 0x4f]],
  // Task 1245: the PDFium build of vendor/ (owner, 2026-12-23); its sha256 is pinned by drawPdfPreview.test.ts
  '.wasm': [[0x00, 0x61, 0x73, 0x6d]],
  '.pdf': [[0x25, 0x50, 0x44, 0x46]],
  '.zip': [[0x50, 0x4b]],
  '.gz': [[0x1f, 0x8b]],
};
const JUNK_EXT = /\.(log|bak|nul|orig|rej|tmp|swp)$/i;
const JUNK_DIR = /(^|\/)(node_modules|\.next|storybook-static|test-results|\.screenshots|\.playwright-mcp|coverage)\//;
// Environment files hold secrets; only a documented template may be committed (Secrets Management).
const ENV_FILE = /(^|\/)\.env(\.(?!example$|template$|sample$)[^/]+)?$/i;
// C0 controls other than tab/newline/carriage return/form feed, C1 controls, zero-width characters, soft hyphen, word
// joiner, bidi embedding/override/isolate controls and tag characters (Trojan Source, hidden prompt text). U+FEFF is
// handled separately: a BOM is allowed only at the start of a .ps1 file.
// eslint-disable-next-line no-control-regex -- control characters are exactly what this pattern refuses
const INVISIBLE =/[\u0000-\u0008\u000B\u000E-\u001F\u007F-\u009F\u200B\u200C\u2060\u00AD\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/u;
export const SECRET_PATTERNS = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/],
  ['JSON Web Token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['Vercel token', /\bvc[pkai]_[A-Za-z0-9]{24,}\b/],
];
const CODE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const KICKOFF = /^tasks\/Sprints\/Sprint_(\d+)_kickoff_prompt_Task_\d+_.+\.md$/;
export const KICKOFF_SECTIONS = ['## Goal', '## Cause', '## Scope', '## Attack surface', '## OWASP', '## UI', '## Mobile adaptation record', '## Acceptance criteria', '## Route', '## Review'];
const KICKOFF_FIRST_SPRINT = 93;
const KICKOFF_MAX_LINES = 200;
// The first task written after the rule of source lines (owner, 2026-12-17); an older one is held to it by name, with source-lines.mjs.
const SOURCE_LINES_FIRST_TASK = 1220;
// Owner, 2026-11-16 (translated): "a kickoff always states the cause of the problem, by fact, and how to solve it".
// "## Cause" holds the fact with its sources and a "Fix:" line; every source is checked on every run, not only at design
// (Task 956 Review 6, F21).
/** The sha256 of a kickoff's text (checkFile has removed a BOM), line endings normalised: the same on Windows and in CI. */
export const kickoffHash = (body) => createHash('sha256').update(String(body).replace(/\r\n/g, '\n')).digest('hex');
// Kickoffs written before the rule, each with the sha256 of its text on 2026-11-16. A listed kickoff whose text differs
// has been revised since, and is held to the rule like any other (Task 956 Review 6, F22).
export const CAUSE_GRANDFATHERED = new Map([
  // 926: its text with the Ukrainian quotes and labels translated on 2026-12-13, because project files are English only, the site's Ukrainian text kept verbatim in a code span (owner, 2026-12-13, "Allow the quote"); no design change (owner, 2026-12-13, A11)
  ['926', 'e40015e21fb0de54e34dd84c6067a3f7139df187171d5530821d813b207cd360'],
  ['939', '0ecb856e27e4aa21c3162fa7f52cd913ad41b9a03e6361a480c0226d66662b54'],
  ['945', '1d83a7d73fc2e07c37a7118c064a777954e057f2b6d715416d370814cb9ad595'],
  ['947', 'b6020fe3733e267d50a0088b95e45c7a9fb4e1aea356759aa973e650b91f14f2'],
  ['948', '329765840da7d46a3a78131445feaa49bb1f0bbf1bf116cbe7a9ffca6eea4f29'],
  // 950, 954, 969: their text plus one "## OWASP" line (React_Security) that Task 991 Review 3 added on 2026-11-24 when the sheet was published; no design change (owner, 2026-11-24)
  ['950', 'c2013f919a5c0ef7659fa224a58c842cd0db4bf0cb8fea98b56ac270290b279f'],
  // 951: its text plus one "## OWASP" line (Path_Traversal_Prevention) that Task 983 added on 2026-11-17 when the sheet was published; no design change
  ['951', '099ddc5e0b2e02a186f10ea3434bcc406a895e3c3f18888fc1769a08dbf91e78'],
  ['952', 'b15e41f19a20eab6ed5b59ac3f33c76bd11b0da497d99f4eac4b1fda0c06738b'],
  ['953', 'b10536cbdee8e2da96847502354e7debb33d72fafd883cd0f05f3358a0772ec2'],
  // 954: again on 2026-12-24, its JSON_Web_Token quote replaced when OWASP rewrote the sheet; no design change (owner, 2026-12-24)
  ['954', 'c7eba4f76e6c6616044900de65ba8e0a8f4e3833e82976e03d99b6f055fe0165'],
  ['955', 'bd2148064d63723bc0d756ce52c9185ea2d542a2ee0b008b41d245acd39319dc'],
  // 957: its text with the Ukrainian quotes and labels translated on 2026-12-13, because project files are English only, the site's Ukrainian text kept verbatim in a code span (owner, 2026-12-13, "Allow the quote"); no design change (owner, 2026-12-13, A11)
  ['957', '006bef69f393f318c4b25ffc10832f43f422e78542e9ce713424c1bbfe0f2168'],
  // 958: its text with the "## OWASP" Secrets_Management quote replaced on 2026-12-09, because the remap of Task 1186 moved the old one to CI_CD_Security; no design change (owner, 2026-12-09, O1189-4)
  ['958', '08eadd16fc44edef0347a1bf1fa6845365de5cf82771ca37002f550bd0a44a9a'],
  // 959: its text with the three "## OWASP" Authentication quotes on the password length replaced on 2026-12-28, because OWASP rewrote those sentences; no design change (owner, 2026-12-28)
  ['959', 'd38cd8e70debc4a27f5afb213b24d5a8059d7d6320e1fdbe2a7401226f5bee9f'],
  ['962', '4bd89a630299e1b1681cd45baf790c0e824c0a0a3c2c8e67b3fedbc1c1d8d858'],
  ['963', '323199cdcaebf74fcb04aa11a2893789ef8a0d4cc6974e9af7375c9b0e3f1762'],
  // 964: its text with the Ukrainian quotes and labels translated on 2026-12-13, because project files are English only; no design change (owner, 2026-12-13, A11)
  ['964', '5cbeae4beae2dd1a75f595a0f2b556fd569ca950ad3feccc032b7556e4f6055e'],
  // 965: its text with the Ukrainian quotes and labels translated on 2026-12-13, because project files are English only; no design change (owner, 2026-12-13, A11)
  ['965', '5df32d37f8aa2f265bc5bcc2b9753663cb811c99443e05b403975d5e946e5242'],
  ['967', '8f3ba3d9990a0c194ac107952440496ad5d12a33761656daf9bf597f70cdb2d2'],
  ['968', 'bf5fb2c03c90c831d24385f1e7e43789536940a93236ddc6aa5e5f1f5153c8ca'],
  ['969', 'b1e6ac561e7acb932ded22d291f5d849af2cafff4081e69bf33721ed6825fd70'],
  ['970', '51719dccf3cdb1336e1aad6adef089bfffab7b9608ed571af184526b3fab3d79'],
  ['971', '437d9cff5b3cca24dcf2df9ae06d09e7235048e3de782990e0791175daefcdc6'],
  ['972', '583db8dfd6f2d1f14ae22eeaa1d404d2b3858cecdc48d50b9d31edefe51eaceb'],
  ['973', 'b4a090613ec51e6ba7ff178679194ceab240b2cf8f9d71c4dbf60afdcdbfb51f'],
  ['974', 'eebe8a3663b3fd13bb70e188a074a48ab57ef928af5f4aac01def394462ca9f1'],
  ['977', 'eaacf89b5378aa8fb43511740c5e17c2a342697427d1891afa0e145f5d73b8cd'],
  ['978', '0d8be55863621a24c648dd05a67f6cf5d2065fe089d73d3d906539a99b5500ca'],
  ['979', '58a98ce14feb3a81c63943deb69ceb80b161a04f035de05aaf5d24deeb910846'],
  ['980', '386d4f95e5d9f7b41c4592d575bf87992c5a98bca353009be1b1f43351c1ffb2'],
]);
const NEW_SECTIONS = new Set(['## Cause']);
/** A `path:line` source (or a range): a repository path with a folder; a bare file name is not a source. */
const PATH_SOURCE = /`([^`\s:]+\/[^`\s:]+\.[A-Za-z0-9]+):(\d+)(?:-(\d+))?`/g;
/** A command or query source in backticks; its quoted output follows on the same line after "→". */
const COMMAND_SOURCE = /`((?:node|npm|npx|gh|git|select|grep|rg) [^`]+)`/gi;
/** An optional line of "## Cause" (by convention its first): the commit its `path:line` sources were read at. */
const READ_AT = /^Read at `?([0-9a-f]{7,40})`?\.?$/i;
// Kickoffs approved before the OWASP gate existed: OWASP_GRANDFATHERED in owasp.mjs, one list for both tools.

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const finding = (rule, message, line) => ({ rule, message, line });

let ts;
const typescript = () => (ts ??= require('typescript'));
let yaml;
const jsYaml = () => (yaml ??= require('js-yaml'));
let postcss;
const postcssParse = () => (postcss ??= require('postcss'));
let mojibakeAllow;

/** All findings for one file. `exists(rel)` answers whether a repository-relative path exists (link checks). */
export function checkFile(rel, buf, { exists = inRepository } = {}) {
  const out = [];
  const ext = path.extname(rel).toLowerCase();
  if (JUNK_EXT.test(rel)) out.push(finding('junk-file', `"${ext}" files never belong in the repository (logs, backups, scratch)`));
  if (ENV_FILE.test(rel)) out.push(finding('env-file', 'environment files hold secrets and never belong in the repository (.env.example is the template)'));
  if (JUNK_DIR.test(rel)) out.push(finding('junk-file', 'build output, dependencies or tool scratch output never belong in the repository'));
  if (buf.length > MAX_BYTES) out.push(finding('too-large', `${buf.length} bytes > ${MAX_BYTES}`));

  if (MAGIC[ext]) {
    if (!MAGIC[ext].some((sig) => sig.every((b, i) => buf[i] === b))) out.push(finding('binary-type', `content is not a ${ext} file`));
    return out;
  }
  if (buf.length === 0) return out;
  if (buf.includes(0)) return [...out, finding('nul-byte', 'NUL byte in a text file (binary content under a text name, or a corrupted write)')];

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    return [...out, finding('not-utf8', 'not valid UTF-8')];
  }
  let body = text;
  if (text.charCodeAt(0) === 0xfeff) {
    if (ext !== '.ps1') out.push(finding('bom', 'UTF-8 BOM (only .ps1 files may carry one)', 1));
    body = text.slice(1);
  }
  const inv = INVISIBLE.exec(body) ?? /\uFEFF/.exec(body);
  if (inv) out.push(finding('invisible-character', `U+${inv[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} — write it as an escape (\\u....) in code; remove it from prose`, lineOf(body, inv.index)));
  const ru = RUSSIAN_LETTER.exec(body);
  if (ru) out.push(finding('russian', `U+${ru[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}, a letter Ukrainian does not have: project files are English and the site's Ukrainian is in messages/uk.json; test data writes it as an escape (\\u....) (checklist A11)`, lineOf(body, ru.index)));
  const conflict = /^(?:<{7}|>{7})(?: |$)/m.exec(body);
  if (conflict && /^={7}$/m.test(body)) out.push(finding('merge-conflict', 'merge conflict marker', lineOf(body, conflict.index)));
  for (const [name, re] of SECRET_PATTERNS) {
    const m = re.exec(body);
    if (m) out.push(finding('secret', `${name} — remove it, then revoke and rotate it (Secrets Management: revoke, rotate, delete)`, lineOf(body, m.index)));
  }
  mojibakeAllow ??= loadAllowlist();
  if (!isAllowlisted(rel, mojibakeAllow)) for (const h of findMojibake(body).slice(0, 3)) out.push(finding('mojibake', `${h.name}: "…${h.snippet}…"`, h.line));

  if (ext === '.json') {
    let parsed = true;
    try { JSON.parse(body); } catch (e) { parsed = false; out.push(finding('json', e.message)); }
    if (rel === 'package.json') for (const m of brokenScripts(body, exists)) out.push(finding('stale-path', m));
    if (parsed) out.push(...localeFindings(rel, body));
  } else if (ext === '.yml' || ext === '.yaml') {
    try { jsYaml().loadAll(body); } catch (e) { out.push(finding('yaml', e.message.split('\n')[0], e.mark ? e.mark.line + 1 : undefined)); }
  } else if (CODE_EXT.test(rel)) {
    const t = typescript();
    const kind = /\.tsx$/i.test(rel) ? t.ScriptKind.TSX : /\.(ts|mts|cts)$/i.test(rel) ? t.ScriptKind.TS : /\.jsx$/i.test(rel) ? t.ScriptKind.JSX : t.ScriptKind.JS;
    const sf = t.createSourceFile(rel, body, t.ScriptTarget.Latest, false, kind);
    for (const d of (sf.parseDiagnostics ?? []).slice(0, 3)) out.push(finding('syntax', t.flattenDiagnosticMessageText(d.messageText, ' '), lineOf(body, d.start ?? 0)));
    out.push(...productCodeFindings(rel, body), ...gitEnvFindings(rel, body, sf, t));
    const cc = commentCyrillicInCode(body, sf, t);
    if (cc) out.push(finding('not-english', `"${cc.word}" in a comment: a comment is English, the site's Ukrainian stays in strings and messages/ (checklist A11)`, cc.line));
    for (const p of commentStalePaths(rel, body, sf, t, exists)) out.push(finding('stale-path', `a comment names \`${p.target}\`, which is not in the repository — point to the current file, or say on the same line that it was removed`, p.line));
    const tn = testNameCyrillic(body, sf, t);
    if (tn) out.push(finding('not-english', `"${tn.word}" in a test name: a test name is English; the locale text it checks goes in the test body (checklist A11)`, tn.line));
  } else if (ext === '.css') {
    let root = null;
    try { root = postcssParse().parse(body, { from: rel }); } catch (e) { out.push(finding('css', e.reason ?? e.message, e.line)); }
    const cc = root && commentCyrillicInCss(root);
    if (cc) out.push(finding('not-english', `"${cc.word}" in a comment: a comment is English (checklist A11)`, cc.line));
  } else if (ext === '.sql') {
    const err = sqlStructure(body);
    if (err) out.push(finding('sql', err.message, err.line));
    const cc = !err && sqlCommentCyrillic(body);
    if (cc) out.push(finding('not-english', `"${cc.word}" in a comment: a comment is English, the Ukrainian a migration writes as data stays in its strings (checklist A11)`, cc.line));
  } else if (ext === '.svg') {
    const m = /<script\b|\son[a-z]+\s*=|javascript:/i.exec(body);
    if (m) out.push(finding('svg-active-content', 'script, event handler or javascript: URL in an SVG', lineOf(body, m.index)));
  } else if (ext === '.md') {
    const cy = cyrillicIn(markdownProse(body));
    if (cy) out.push(finding('not-english', `"${cy.word}": project files are English only, Ukrainian is for talking in the sessions; translate it (the owner's words faithfully); the site's Ukrainian text is quoted verbatim only inside a code span or a code block (checklist A11)`, cy.line));
    for (const l of brokenLinks(rel, body, exists)) out.push(finding('broken-link', `relative link target does not exist: ${l.target}`, l.line));
    for (const p of stalePaths(rel, body, exists)) {
      out.push(p.script
        ? finding('stale-path', `names \`${p.target}\`, which is not a package.json script — name the current command, or say on the same line that it was removed`, p.line)
        : p.kind === 'route' ? finding('stale-path', `names the route \`${p.target}\`, which no page or route handler under src/app serves — name the current route, or say on the same line that it was removed`, p.line)
        : p.kind === 'key' ? finding('stale-path', `names the message key \`${p.target}\`, which messages/en.json does not have — name the current key, or say on the same line that it was removed`, p.line)
        : finding('stale-path', `names \`${p.target}\`, which is not in the repository — point to the current file, or say on the same line that it was removed`, p.line));
    }
    out.push(...ledgerFindings(rel, body, exists));
    out.push(...reviewFileFindings(rel, body));
    const k = KICKOFF.exec(rel);
    // Every choice and finding stands on a quoted sentence of its source (checklist A3); the quotes are looked up by source-lines.mjs.
    if ((k || REVIEW_FILE.test(rel)) && Number(/Task_(\d+)_/.exec(rel)?.[1]) >= SOURCE_LINES_FIRST_TASK) out.push(...recordProblems(body));
    if (k && Number(k[1]) >= KICKOFF_FIRST_SPRINT) {
      const task = /_Task_(\d+)_/.exec(rel)?.[1];
      out.push(...kickoffFindings(body, { task }), ...reviewSectionFindings(body, task), ...owaspFindings(rel, body));
    }
  }
  // Every other text file (JSON, YAML, text, HTML, PowerShell, shell, a patch) holds no Cyrillic at all, unless it is
  // the site's own words: messages/, or what a page or a Story printed, captured as evidence (owner, 2026-12-13: two
  // review ledgers quoted the owner in Ukrainian and a Sprint 0 task was a .txt; code, CSS, SQL and Markdown have
  // their own checks above).
  if (!CODE_EXT.test(rel) && !['.css', '.sql', '.md'].includes(ext) && !CYRILLIC_DATA.test(rel)) {
    const cy = cyrillicIn(body);
    if (cy) out.push(finding('not-english', `"${cy.word}": project files are English only; the site's Ukrainian is in messages/, and a captured page belongs in docs/sessions/evidence/ (checklist A11)`, cy.line));
  }
  return out;
}

// The site's own words: its messages, and what its pages and Stories printed, captured as evidence of a check.
export const CYRILLIC_DATA = /^(?:messages\/|docs\/sessions\/evidence\/|docs\/sessions\/assets\/|docs\/sessions\/[^/]+-assets\/|docs\/reviews\/artifacts\/)/;

let repoPaths;
/** True when the repository-relative path is a tracked or untracked-not-ignored file, or a folder holding one: what a
 *  clean checkout (CI) contains once the work is committed. Ignored files (local evidence, build output) do not count,
 *  so a reference passes or fails the same way on the agent's machine and in CI. */
export function inRepository(p) {
  repoPaths ??= pathSet([...zlist(git(['ls-files', '-z'])), ...zlist(git(['ls-files', '-z', '--others', '--exclude-standard']))]);
  return repoPaths.has(String(p).replace(/\/+$/, ''));
}

/** The files that exist under ROOT and every folder holding one. */
function pathSet(files) {
  const set = new Set();
  for (const f of files) {
    if (!existsSync(path.join(ROOT, f))) continue;
    set.add(f);
    for (let d = path.posix.dirname(f); d !== '.'; d = path.posix.dirname(d)) set.add(d);
  }
  return set;
}

let internalPaths;
/** The existence test for the references of `rel`: an internal file (Task 1115) may also name the internal files on this
 *  PC; a public file sees only the repository, as CI does, where no internal file exists. */
export function existsFor(rel) {
  if (!isInternalPath(rel)) return inRepository;
  return (p) => inRepository(p) || (internalPaths ??= pathSet(internalFiles(ROOT))).has(String(p).replace(/\/+$/, ''));
}

// Records of the past keep the paths they had; everything else is policy or reference an agent acts on.
// docs/rules/migration/<date>/ holds the rule texts as they were before a migration, verbatim, for rules-migration.test.mjs.
const HISTORY_DOC = /^(docs\/(sessions|reviews|governance-reports)\/|docs\/rules\/migration\/|docs\/backlog-archive\.md$|tasks\/|reports\/)/;
const INLINE_PATH = /`((?:\.github|\.claude|\.githooks|\.storybook|\.agents|scripts|src|docs|supabase|messages|public|playwright)\/[^`\s]+?)(?::\d+(?:[-,]\d+)*)?`/g;
// A line that itself says the file is gone, or that the work will create it, may name a path that is not there. Only
// words that say so: "was", "were", "new", "will", "adds" and "legacy" alone say nothing about a file (2026-12-13: "The new
// hook `.claude/tools/<name>.mjs`" and "Agents will run `node scripts/<name>.mjs`" passed with neither file in the
// repository).
export const PATH_HISTORY_LINE = /\b(removed|deleted|retired|replaced|superseded|no longer|renamed|moved|former|creates?|will (?:be )?(?:created|added|written|made)|to be created|gitignored|not in git|not exist|local[- ]only|is gone|are gone|generates)\b/i;

/** Inline-code repository paths in an active document that point at nothing (rules naming deleted hooks, docs naming
 *  deleted components): an agent following them acts on a file that does not exist. */
export function stalePaths(rel, body, exists, refs = {}) {
  if (HISTORY_DOC.test(rel)) return [];
  const out = [];
  let fence = false;
  body.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
    if (PATH_HISTORY_LINE.test(line)) return;
    // The file a command runs exists, in a code span or a code block, in whatever folder (owner, 2026-12-13,
    // translated: "write a script for such gaps right away"): docs/qa-rules.md told agents to run
    // `node qa-import/validate-ui-navigation.mjs`, a file in no commit, and INLINE_PATH reads only a code span that
    // starts with a path in one of the repository's own top folders.
    for (const target of commandFiles(line, fence)) if (!exists(target)) out.push({ target, line: i + 1 });
    if (fence) return;
    for (const m of line.matchAll(INLINE_PATH)) {
      if (/[*{}<>$|#?]|\.\.|\u2026|YYYY|NNN/.test(m[1])) continue;
      const target = m[1].replace(/[.,;:)]+$/, '').replace(/\/+$/, '');
      if (!exists(target)) out.push({ target, line: i + 1 });
    }
    for (const m of line.matchAll(NPM_RUN)) {
      if (!scripts().has(m[1])) out.push({ target: `npm run ${m[1]}`, line: i + 1, script: true });
    }
    // A code span that names a file in any other folder, a route of the site or a message key names one that exists
    // (owner, 2026-12-13): docs/qa-rules.md named `qa-import/qa-test-suite.json` and the routes `/admin/badges` and
    // `/admin/pages-admin`, none of which exists.
    for (const m of line.matchAll(/`([^`\s]+)`/g)) {
      const ref = missingReference(m[1], exists, { ...refs, rel, line });
      if (ref) out.push({ ...ref, line: i + 1 });
    }
  });
  return out;
}

const TOP_FOLDER = /^(?:\.github|\.claude|\.githooks|\.storybook|\.agents|scripts|src|docs|supabase|messages|public|playwright)\//;
const OTHER_FILE = /^[\w.-]+(?:\/[\w.@()[\]-]+)+\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts|json|jsonl|md|sql|ya?ml|css|ps1|sh|py|txt|html|svg)$/;
const SEGMENT = String.raw`(?:[\w.-]+|\[\[?(?:\.\.\.)?\w+\]\]?)`;
const ROUTE = new RegExp(String.raw`^\/${SEGMENT}(?:\/${SEGMENT})*\/?$`);
const MESSAGE_KEY = /^[a-z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/;
const FILE_EXT = /\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts|json|jsonl|md|sql|ya?ml|css|ps1|sh|py|txt|html|svg|png|jpg|log|env|lock|toml)$/i;
const LOCALE_PREFIX = /^\/(?:sq|en|uk|it)(?=\/|$)/;
// A file inside an archive (`demo_tailadmin_com.zip/css/style.css`) or on a site (`demo.tailadmin.com/tooltips.html`).
const ELSEWHERE = /^(?:[\w.-]+\.(?:zip|tar|tgz|gz|7z)|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|app|al|co|so))\//i;
let ignoredTops;
/** The top folders the root .gitignore names (`/node_modules`, `/.screenshots/`): a tool's output or local evidence,
 *  never in the repository, so a document's path into one names no repository file. */
export function ignoredTop(p, root = ROOT) {
  if (!ignoredTops) {
    ignoredTops = new Set();
    try {
      for (const raw of readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n')) {
        const m = /^\/?([\w.-]+)\/?\s*$/.exec(raw.trim());
        if (m && !raw.trim().startsWith('!')) ignoredTops.add(m[1]);
      }
    } catch { /* no .gitignore: none */ }
  }
  return ignoredTops.has(p.split('/')[0]);
}

/** What one code span names that does not exist: a file outside INLINE_PATH's folders, a route of the site, or a key of
 *  `messages/en.json`; null when it names none, or one that exists. */
export function missingReference(span, exists, { routes = appRoutes(), keys = messageKeys(), rel = '', line = '', tails = null } = {}) {
  const s = span.replace(/[.,;:]+$/, '');
  if (/[*{}<>$|#?]|\.\.(?!\.)|…|YYYY|NNN/.test(s.replace(/\[\[?\.\.\.\w+\]\]?/g, ''))) return null;
  if (OTHER_FILE.test(s) && !TOP_FOLDER.test(s) && !/^(?:node|https?|file):/.test(s)) {
    // A short path is read the way a reader finds it: from the root, from the document's folder, or as the tail of a
    // file of the repository (`admin/page.tsx` for `src/app/[locale]/admin/page.tsx`); a tool's output folder is
    // gitignored and never in it.
    if (ignoredTop(s) || ELSEWHERE.test(s) || gitIgnored(s)) return null;
    const near = path.posix.normalize(path.posix.join(path.posix.dirname(rel), s));
    if (exists(s) || exists(near)) return null;
    return (tails ?? repositoryTails(rel)).has(s) ? null : { target: s, kind: 'file' };
  }
  if (ROUTE.test(s)) {
    const local = LOCALE_PREFIX.test(s);
    const segs = s.replace(LOCALE_PREFIX, '').split('/').filter(Boolean);
    if (!segs.length) return null;
    // Only a span that is a route of this site: with a locale prefix, or starting at a top segment the app has.
    if (!local && !routes.tops.has(segs[0])) return null;
    return routes.patterns.some((p) => routeMatches(p, segs)) ? null : { target: s, kind: 'route' };
  }
  if (MESSAGE_KEY.test(s) && !FILE_EXT.test(s)) {
    const parts = s.split('.');
    if (!keys.tops.has(parts[0])) return null;
    // `auth`, `storage` and `public` are also Postgres schemas (`auth.users`): a two-part key is read as a message key
    // only on a line that speaks of messages or keys, a longer one only below a namespace messages/en.json has.
    if (parts.length === 2 ? !/messages\/|\bkeys?\b|\bt\(|\blabels?\b/i.test(line) : !keys.paths.has(parts.slice(0, 2).join('.'))) return null;
    return keys.paths.has(s) ? null : { target: s, kind: 'key' };
  }
  return null;
}

/** A route pattern (the URL segments of a page or route handler, `[x]` dynamic) against the segments a document names. */
export function routeMatches(pattern, segs) {
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i];
    if (/^\[\[?\.\.\./.test(p)) return /^\[\[/.test(p) ? true : segs.length > i;
    if (i >= segs.length) return false;
    if (/^\[\w+\]$/.test(p)) continue;
    if (p !== segs[i]) return false;
  }
  return segs.length === pattern.length;
}

const tailCache = new Map();
/** Every tail of every path a document of `rel` may name (`a/b/c.ts` gives `b/c.ts` and `c.ts`): the repository's
 *  files, and the internal files for an internal document (existsFor). */
export function repositoryTails(rel) {
  const internal = isInternalPath(rel);
  if (tailCache.has(internal)) return tailCache.get(internal);
  inRepository('');
  const files = internal ? [...repoPaths, ...(internalPaths ??= pathSet(internalFiles(ROOT)))] : [...repoPaths];
  const out = new Set();
  for (const p of files) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) out.add(parts.slice(i).join('/')); }
  tailCache.set(internal, out);
  return out;
}

let routeCache;
/** The routes of `src/app`: every folder holding a page or a route handler, route groups `(x)`, parallel slots `@x`
 *  and the `[locale]` segment left out (https://nextjs.org/docs/app/getting-started/project-structure). */
export function appRoutes(root = ROOT) {
  if (routeCache && root === ROOT) return routeCache;
  const patterns = [];
  const walk = (dir, segs) => {
    let names;
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (names.some((n) => n.isFile() && /^(?:page|route)\.(?:tsx|ts|jsx|js|mdx)$/.test(n.name))) patterns.push(segs);
    for (const n of names) {
      if (!n.isDirectory() || n.name.startsWith('_') || n.name === '__tests__') continue;
      const skip = /^\(.*\)$/.test(n.name) || n.name.startsWith('@') || n.name === '[locale]';
      walk(path.join(dir, n.name), skip ? segs : [...segs, n.name]);
    }
  };
  walk(path.join(root, 'src', 'app'), []);
  const out = { patterns, tops: new Set(patterns.map((p) => p[0]).filter((t) => t && !t.startsWith('['))) };
  if (root === ROOT) routeCache = out;
  return out;
}

let keyCache;
/** The key paths of `messages/en.json`, objects and leaves, and its top namespaces. */
export function messageKeys(root = ROOT) {
  if (keyCache && root === ROOT) return keyCache;
  const paths = new Set();
  let json = {};
  try { json = JSON.parse(readFileSync(path.join(root, 'messages', 'en.json'), 'utf8')); } catch { /* no messages: no keys */ }
  const walk = (o, pre) => { for (const [k, v] of Object.entries(o)) { const p = pre ? `${pre}.${k}` : k; paths.add(p); if (v && typeof v === 'object') walk(v, p); } };
  walk(json, '');
  const out = { paths, tops: new Set(Object.keys(json)) };
  if (root === ROOT) keyCache = out;
  return out;
}

// A command that runs a file: node, tsx, bash, sh, python, PowerShell -File, npx tsx, npx vitest run, npx playwright test.
const RUNNER = /(?:^|[\s;&|(])((?:npx\s+)?(?:node|tsx|bash|sh|python3?|py|pwsh|powershell)(?:\.exe)?|npx\s+(?:vitest\s+run|vitest|playwright\s+test))\s+([^\n]*)/g;
const RUN_FILE = /^[\w.@-]+\/[\w./@-]*\.(?:mjs|cjs|js|ts|mts|tsx|ps1|sh|py)$/;

/** The files the commands of one line run: in a code span of prose, or anywhere on a line of a code block. */
export function commandFiles(line, inFence = false) {
  const spans = inFence ? [line] : [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const out = [];
  for (const span of spans) {
    for (const m of span.matchAll(RUNNER)) {
      for (const raw of m[2].split(/\s+/)) {
        if (/^[;&|]/.test(raw)) break;
        const token = raw.replace(/^['"]|['",;)]+$/g, '').replace(/^\.\//, '');
        if (!token || token.startsWith('-') || /[*{}<>$|#?]|\.\.|\u2026|YYYY|NNN/.test(token)) continue;
        if (RUN_FILE.test(token)) out.push(token);
      }
    }
  }
  return [...new Set(out)];
}

const NPM_RUN = /\bnpm run ([a-z0-9][\w:.-]*\w)/gi;
let scriptNames;
/** The script names of the root package.json. */
export function scripts() {
  if (!scriptNames) {
    try { scriptNames = new Set(Object.keys(JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts ?? {})); } catch { scriptNames = new Set(); }
  }
  return scriptNames;
}
/** For tests: replace the known script names. */
export function setScripts(names) { scriptNames = new Set(names); }

/** package.json scripts that run a file which is not in the repository, or call a script that does not exist. */
export function brokenScripts(pkgText, exists) {
  let pkg;
  try { pkg = JSON.parse(pkgText); } catch { return []; }
  const all = pkg.scripts ?? {};
  const out = [];
  for (const [name, cmd] of Object.entries(all)) {
    for (const m of String(cmd).matchAll(/(?:^|[\s&;|(])(?:node|tsx|npx tsx|bash|sh)\s+((?:\.?\/)?[\w.\/-]+\.(?:mjs|cjs|js|ts|sh))\b/g)) {
      const p = m[1].replace(/^\.\//, '');
      if (!exists(p)) out.push(`script "${name}" runs ${p}, which is not in the repository`);
    }
    for (const m of String(cmd).matchAll(/npm run ([\w:.-]+)/g)) if (!(m[1] in all)) out.push(`script "${name}" calls npm run ${m[1]}, which does not exist`);
  }
  return out;
}

/** Relative Markdown links whose target is missing. Code fences and inline code are ignored. */
export function brokenLinks(rel, body, exists) {
  const masked = body
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`+[^`\n]*`+/g, (m) => ' '.repeat(m.length));
  const out = [];
  for (const m of masked.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1].split('#')[0];
    if (!target || /^(https?:|mailto:|tel:|data:|\/)/i.test(target)) continue;
    if (!/^[\w.\/~%()\u0080-\uFFFF-]+$/.test(target) || !/[./]/.test(target)) continue;
    let decoded = target;
    try { decoded = decodeURIComponent(target); } catch { /* keep raw */ }
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), decoded));
    if (resolved.startsWith('../') || !exists(resolved)) out.push({ target, line: lineOf(body, m.index) });
  }
  return out;
}

const FINDINGS_LEDGER = /^docs\/security\/.+\/findings[^/]*\.md$/;
const FINDING_ROW = /^\| ([A-Z]+-\d+) \|/;
/**
 * The golden rule (owner, 2026-11-07, translated: "you are forbidden to walk past the gaps you find and only report that
 * you found something but did not fix it; this must be a golden, inviolable rule, always"). Every finding row of an
 * audit ledger ends in one of: `fixed …` with the existing test or tool that proves it; `not a gap …` with the existing
 * test that proves the control holds; `accepted …` only with the owner's decision (D<n>) and its existing test; or the
 * open task(s) `Task N` that close it, each of whose kickoff cites the finding's ID (the backlog row when the task has no
 * kickoff yet). A finding that is only reported fails.
 */
export function ledgerFindings(rel, body, exists, { root = ROOT } = {}) {
  if (!FINDINGS_LEDGER.test(rel)) return [];
  const out = [];
  const backlogFile = path.join(root, 'docs', 'backlog.md');
  const backlog = existsSync(backlogFile) ? readFileSync(backlogFile, 'utf8') : '';
  const kickoffDir = path.join(root, 'tasks', 'Sprints');
  const kickoffs = existsSync(kickoffDir) ? readdirSync(kickoffDir) : [];
  const paths = (s) => [...s.matchAll(/`([^`\s]+\/[^`\s]+\.[a-z]+)(?::\d+)?`/g)].map((m) => m[1]).filter((p) => exists(p));
  body.split('\n').forEach((line, i) => {
    const m = FINDING_ROW.exec(line);
    if (!m) return;
    const id = m[1];
    const status = line.replace(/\s*\|\s*$/, '').split(' | ').pop().trim();
    const bad = (message) => out.push(finding('finding-status', `${id}: ${message}`, i + 1));
    if (/^fixed\b/i.test(status)) { if (!paths(status).length) bad('"fixed" names the existing test or tool that proves it (a backticked path)'); return; }
    if (/^not a gap\b/i.test(status)) { if (!paths(status).length) bad('"not a gap" names the existing test that proves the control holds (a backticked path)'); return; }
    if (/^accepted\b/i.test(status)) {
      if (!/\bD\d+\b/.test(status)) bad('only the owner accepts a risk: name the owner decision (D<n>), or fix it, or hand it to a task');
      else if (!paths(status).length) bad('an accepted risk names the existing test that bounds it (a backticked path)');
      return;
    }
    const tasks = [...status.matchAll(/\bTask (\d+)\b/g)].map((t) => t[1]);
    if (!tasks.length) { bad('only reported: fix it (with its test), hand it to an open task that cites it, or name the owner decision that accepts it'); return; }
    for (const n of new Set(tasks)) {
      if (!backlog.includes(`**${n}**`)) { bad(`Task ${n} is not an open task of docs/backlog.md`); continue; }
      const k = kickoffs.find((f) => new RegExp(`^Sprint_\\d+_kickoff_prompt_Task_${n}_`).test(f));
      if (k ? !readFileSync(path.join(kickoffDir, k), 'utf8').includes(id) : !new RegExp(`\\*\\*${n}\\*\\*[^\\n]*\\b${id}\\b`).test(backlog)) {
        bad(`Task ${n} does not cite ${id} (${k ? `tasks/Sprints/${k}` : 'its docs/backlog.md row; it has no kickoff yet'}): the finding is closed only by a task that carries it`);
      }
    }
  });
  return out;
}

let icuParse;
/** Locale data (owner 2026-11-07: "quality protection" of the translations, not a key census): every value of every
 *  locale through locale-safety.mjs M1-M5 (markup, dangerous schemes, plain http, ICU validity, placeholder parity) at
 *  every commit (pre-commit hook) and CI run — the locale under check from its own (staged) text, the others from disk. */
export function localeFindings(rel, body) {
  const locale = /^messages\/([a-z]{2})\.json$/.exec(rel)?.[1];
  if (!locale || !LOCALES.includes(locale)) return [];
  const messages = {};
  for (const l of LOCALES) {
    try { messages[l] = l === locale ? JSON.parse(body) : JSON.parse(readFileSync(path.join(ROOT, 'messages', `${l}.json`), 'utf8')); } catch { /* that file's own check reports it */ }
  }
  icuParse ??= loadParser(ROOT);
  return localeCheck(messages, [], icuParse)
    .filter((f) => /^M[1-5]$/.test(f.id) || (f.id === 'M0' && !f.at.startsWith('src/')))
    .map((f) => finding('locale', `${f.id} ${f.at}: ${f.message} (scripts/quality/locale-safety.mjs)`));
}

// Checklist A11 (owner, 2026-11-19, translated: "Russian again. You keep switching to it, although it is forbidden!"):
// the letters of Russian that Ukrainian does not have (written here as escapes), are a finding in every file.
export const RUSSIAN_LETTER = /[\u044b\u044d\u0451\u044a\u042b\u042d\u0401\u042a]/u;

// Checklist A11, its second half (owner, 2026-12-13, translated: "the project's files must be English only; Ukrainian is
// used only when talking in the sessions; do not confuse these two rules"): the prose of a Markdown file holds no
// Cyrillic, the owner's words translated; the site's Ukrainian text is quoted verbatim only inside a code span or a
// code block (owner, 2026-12-13, the choice "Allow the quote (Recommended)" (translated): records that replaced the
// quotes with English words stated values messages/uk.json does not hold).
/** The first Cyrillic word of a text, with its line, or null. */
export function cyrillicIn(body) {
  const m = /\p{Script=Cyrillic}+/u.exec(String(body));
  return m ? { word: m[0], line: lineOf(String(body), m.index) } : null;
}

/** A Markdown text with its fenced code blocks and code spans blanked, every line kept: the prose a reader reads.
 *  A fence opens on a line that starts (up to three spaces) with three or more backticks or tildes and closes on a
 *  line of the same character, at least as long; an unclosed one runs to the end. A code span is a run of backticks to
 *  the next run of the same length, inside one paragraph (https://spec.commonmark.org/0.31.2/#code-spans,
 *  #fenced-code-blocks). */
export function markdownProse(body) {
  let fence = null;
  const lines = String(body).split('\n').map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
      return '';
    }
    if (f) { fence = f[1]; return ''; }
    return line;
  });
  return lines.join('\n').replace(/(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[^])*?[^`])\1(?!`)/g, (m) => m.replace(/[^\n]/g, ' '));
}

// The same rule for code (owner, 2026-12-13): a comment is project prose, so it is English. The site's Ukrainian in a
// string, a template, JSX text or a regular expression is product data (the uk locale, its test and Story data) and is
// not held by this rule. The comments are the ones TypeScript's parser finds: ts.getLeadingCommentRanges at the full
// start of every node and token, and ts.getTrailingCommentRanges at its end (a comment on the same line as the token
// before it is a trailing one, https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API). No range is read
// from JSX text or from the end of a token that JSX text follows, so "//" inside a string, a regular expression or JSX
// text is never read as a comment.
/** The first Cyrillic word inside a comment of a parsed code file, with its line, or null. */
export function commentCyrillicInCode(body, sf, t) {
  for (const r of codeComments(body, sf, t)) {
    const m = /\p{Script=Cyrillic}+/u.exec(body.slice(r.pos, r.end));
    if (m) return { word: m[0], line: lineOf(body, r.pos + m.index) };
  }
  return null;
}

/** Every comment of a code file, in source order, as the TypeScript parser reads it: the leading and trailing comment
 *  ranges of every token, none inside JSX text (`// x` there is text the page shows). */
export function codeComments(body, sf, t) {
  const K = t.SyntaxKind;
  const beforeJsxText = (node, parent) => node.kind === K.JsxText || node.kind === K.GreaterThanToken
    || (node.kind === K.CloseBraceToken && parent?.kind === K.JsxExpression)
    || [K.JsxElement, K.JsxSelfClosingElement, K.JsxFragment, K.JsxOpeningElement, K.JsxClosingElement, K.JsxOpeningFragment, K.JsxClosingFragment, K.JsxExpression].includes(node.kind);
  const seen = new Set();
  const out = [];
  const read = (ranges) => { for (const r of ranges ?? []) if (!seen.has(r.pos)) { seen.add(r.pos); out.push(r); } };
  const visit = (node, parent) => {
    if (node.kind !== K.JsxText) read(t.getLeadingCommentRanges(body, node.pos));
    if (!beforeJsxText(node, parent)) read(t.getTrailingCommentRanges(body, node.end));
    for (const child of node.getChildren(sf)) visit(child, node);
  };
  visit(sf, null);
  return out.sort((a, b) => a.pos - b.pos);
}

const COMMENT_PATH = /(?:^|[\s`'"(])((?:\.github|\.claude|\.githooks|\.storybook|scripts|src|docs|supabase|messages|public|playwright|tasks)\/[\w./@()[\]-]*\.(?:mjs|cjs|js|jsx|ts|tsx|mts|json|md|sql|ya?ml|css|ps1|sh))(?::\d+)?(?=$|[\s`'",;:)\]])/g;

/** The repository paths a comment of a code file names that point at nothing (owner, 2026-12-13: nine comments named
 *  pages and files moved away, `src/components/ui/AppImage.tsx` for `src/design-system/media/AppImage.tsx`). A line
 *  that, with the line before it, says the file is gone or will be made is history; a path into an internal folder
 *  is checked only where the internal files are (this PC), as CI has none. */
export function commentStalePaths(rel, body, sf, t, exists = existsFor(rel), internalHere = internalFilesHere(), ignored = gitIgnored) {
  if (HISTORY_DOC.test(rel)) return [];
  const out = [];
  const source = body.split('\n');
  for (const r of codeComments(body, sf, t)) {
    const first = lineOf(body, r.pos);
    body.slice(r.pos, r.end).split('\n').forEach((text, i) => {
      const n = first + i;
      // A sentence wraps over `//` lines, each its own comment: the source line before counts too.
      if (PATH_HISTORY_LINE.test(text) || (n > 1 && PATH_HISTORY_LINE.test(source[n - 2]))) return;
      for (const m of text.matchAll(COMMENT_PATH)) {
        const p = m[1];
        if (/[*{}<>$]|\.\.|YYYY|NNN/.test(p) || ignoredTop(p) || ignored(p)) continue;
        if (isInternalPath(p) && !isInternalPath(rel) && !internalHere) continue;
        const seen = isInternalPath(p) && !isInternalPath(rel) ? existsFor('docs/x.md') : exists;
        if (!seen(p)) out.push({ target: p, line: n });
      }
    });
  }
  return out;
}

const ignoredCache = new Map();
/** Whether .gitignore covers a path (`git check-ignore`, https://git-scm.com/docs/git-check-ignore: exit 0 ignored,
 *  1 not): a test's saved login state or a report a script writes is local by design. */
export function gitIgnored(p) {
  if (!ignoredCache.has(p)) ignoredCache.set(p, spawnSync('git', ['check-ignore', '-q', '--', p], { cwd: ROOT, windowsHide: true }).status === 0);
  return ignoredCache.get(p);
}

let internalHereCache;
/** Whether the internal files are on this machine (the owner's PC); CI checks out the public repository alone. */
export function internalFilesHere() {
  internalHereCache ??= existsSync(path.join(ROOT, 'docs')) && existsSync(path.join(ROOT, 'CLAUDE.md'));
  return internalHereCache;
}

// A test name is project prose too (.claude/rules/shared/project-language.md: "test names"): the first argument of
// test(), it() or describe(), with their .each, .skip, .only, .todo and .concurrent forms, holds no Cyrillic.
/** The first Cyrillic word in the name of a test, with its line, or null. */
export function testNameCyrillic(body, sf, t) {
  const K = t.SyntaxKind;
  const root = (e) => (t.isPropertyAccessExpression(e) ? root(e.expression) : t.isCallExpression(e) ? root(e.expression) : e);
  let hit = null;
  const visit = (node) => {
    if (hit) return;
    if (t.isCallExpression(node)) {
      const callee = root(node.expression);
      const name = node.arguments[0];
      if (t.isIdentifier(callee) && ['test', 'it', 'describe'].includes(callee.text) && name
        && (name.kind === K.StringLiteral || name.kind === K.NoSubstitutionTemplateLiteral || name.kind === K.TemplateExpression)) {
        const text = body.slice(name.getStart(sf), name.end);
        const m = /\p{Script=Cyrillic}+/u.exec(text);
        if (m) { hit = { word: m[0], line: lineOf(body, name.getStart(sf) + m.index) }; return; }
      }
    }
    t.forEachChild(node, visit);
  };
  visit(sf);
  return hit;
}

/** The first Cyrillic word inside a comment of a parsed CSS file (PostCSS's own comment nodes), with its line, or null. */
export function commentCyrillicInCss(root) {
  let hit = null;
  root.walkComments((c) => {
    const m = hit ? null : /\p{Script=Cyrillic}+/u.exec(c.text);
    if (m) hit = { word: m[0], line: c.source?.start?.line };
  });
  return hit;
}

// Checklist A8 (owner, 2026-12-13, translated: "it must be a script (gate), because you keep breaking the rules"): no code
// sets a variable that points Git at another repository, work tree or index. The first run of pre-push.mjs (removed on
// 2026-12-15) set GIT_DIR to this repository's .git, and the `git init` of two tests it started wrote core.worktree into
// its .git/config. A program
// that needs a repository gets one of its own. Only a test may set one, to a decoy it creates, with `git-env-decoy:` and
// its reason on the same line.
export const GIT_ENV = /^(GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_COMMON_DIR|GIT_ALTERNATE_OBJECT_DIRECTORIES)$/;
const GIT_ENV_DECOY = /git-env-decoy:\s*\S/;
export function gitEnvFindings(rel, body, sf, t) {
  const out = [];
  const lines = body.split('\n');
  const flag = (node, name) => {
    const line = lineOf(body, node.getStart(sf));
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) && GIT_ENV_DECOY.test(lines[line - 1] ?? '')) return;
    out.push(finding('git-env', `sets ${name}, which points Git at another repository: a started program (a test's \`git init\`, a commit) then writes there; give it a repository of its own (checklist A8)`, line));
  };
  const nameOf = (n) => (n && (t.isIdentifier(n) || t.isStringLiteral(n) || t.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);
  const visit = (node) => {
    if (t.isPropertyAssignment(node) || t.isShorthandPropertyAssignment(node)) {
      const name = nameOf(node.name);
      if (name && GIT_ENV.test(name)) flag(node, name);
    } else if (t.isBinaryExpression(node) && node.operatorToken.kind === t.SyntaxKind.EqualsToken) {
      const left = node.left;
      const name = t.isPropertyAccessExpression(left) ? left.name.text : t.isElementAccessExpression(left) ? nameOf(left.argumentExpression) : null;
      if (name && GIT_ENV.test(name)) flag(node, name);
    }
    t.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Product code: the client sinks of client-sinks.mjs (K1-K8) and the translation calls that bypass next-intl's text
 *  output (locale-safety.mjs M6), on the file's own text, at every commit (pre-commit hook) and CI run. */
export function productCodeFindings(rel, body) {
  if (!SINK_PRODUCT(rel)) return [];
  const sinks = sinkScan([{ file: rel, text: body }]).filter((f) => f.file === rel)
    .map((f) => finding('client-sink', `${f.id} ${f.message} (scripts/quality/client-sinks.mjs)`, f.line || undefined));
  icuParse ??= loadParser(ROOT);
  const bypass = localeCheck({}, [{ file: rel, text: body }], icuParse, [])
    .filter((f) => f.id === 'M6' || (f.id === 'M0' && f.at === rel))
    .map((f) => finding('locale', `${f.id} ${f.message} (scripts/quality/locale-safety.mjs)`, Number(/:(\d+)$/.exec(f.at)?.[1]) || undefined));
  return [...sinks, ...bypass];
}

let owaspData;
/** The OWASP gate on a kickoff (scripts/quality/owasp.mjs): "## OWASP" names every sheet the task triggers, with a quote
 *  verified against the sheet's text and the acceptance criteria that implement it; a written review has its record
 *  under docs/security/owasp/reviews/. */
export function owaspFindings(rel, body) {
  const task = /_Task_(\d+)_/.exec(rel)?.[1];
  if (OWASP_GRANDFATHERED.has(task)) return [];
  owaspData ??= { registry: loadJson(REGISTRY, ROOT), controls: loadJson(CONTROLS, ROOT) };
  if (!owaspData.registry || !owaspData.controls) return [finding('owasp', `${REGISTRY} or ${CONTROLS} is missing: run node scripts/quality/owasp.mjs sync`)];
  return [...checkKickoff(body, owaspData.registry, owaspData.controls), ...checkReview(body, owaspData.registry, owaspData.controls, [], { record: readReviewRecord(rel, ROOT) })]
    .filter((f) => !f.message.startsWith('missing section "## OWASP"')) // kickoffFindings reports the missing section
    .map((f) => finding('owasp', f.message, f.line));
}

/** The number of lines of a repository file (a final newline ends the last line), or null when it is not a regular file
 *  inside the repository (a path that leaves the root, or a folder, is never read). */
export function lineCount(rel, { root = ROOT } = {}) {
  const abs = path.resolve(root, rel);
  const inside = path.relative(root, abs);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  const buf = readRegularFile(abs);
  return buf ? countLines(buf) : null;
}

/** The number of lines of a text (a final newline ends the last line). */
function countLines(buf) {
  const lines = buf.toString('utf8').split('\n');
  return lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
}

const HEX_COMMIT = /^[0-9a-f]{7,40}$/i;
/**
 * The files of a commit, read with Git: `exists(sha)` is true for a commit of this repository, `lineCount(sha, rel)` is the
 * number of lines of the file `rel` in it, or null when it holds no such file. CI checks out every branch and tag
 * (`fetch-depth: 0`), so a commit the owner pushed with the branch is there; one that is not makes the check fail, never
 * skip.
 */
export const commitLines = {
  exists: (sha) => HEX_COMMIT.test(sha) && spawnSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: ROOT, windowsHide: true }).status === 0,
  lineCount: (sha, rel) => {
    if (!HEX_COMMIT.test(sha)) return null;
    const r = spawnSync('git', ['cat-file', 'blob', `${sha}:${rel}`], { cwd: ROOT, encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true });
    return r.status === 0 ? countLines(r.stdout) : null;
  },
};

/** The lines of one section (without its heading) and the 1-based number of its first line, or null without the section. */
function sectionLines(lines, heading) {
  const i = lines.findIndex((l) => l.trim() === heading);
  if (i < 0) return null;
  const end = lines.findIndex((l, j) => j > i && /^## /.test(l));
  return { first: i + 2, lines: lines.slice(i + 1, end < 0 ? undefined : end) };
}

/**
 * "## Cause" names the fact behind the problem with its sources and the fix: a `path:line` source is a file that has
 * that line, a command source quotes its output after "→" (F21). An optional "Read at <commit>" line names the commit
 * the sources were read at; they are then looked up there, so a fix that deletes or shortens the file leaves its kickoff
 * valid (F26). Without that line the file now is read. `lineCount(rel)` reads the file now; `atCommit` reads a commit
 * (`commitLines`).
 */
export function causeFindings(lines, { lineCount: count = lineCount, atCommit = commitLines } = {}) {
  const out = [];
  const cause = sectionLines(lines, '## Cause');
  const readAt = cause?.lines.findIndex((l) => READ_AT.test(l.trim())) ?? -1;
  const sha = readAt < 0 ? null : READ_AT.exec(cause.lines[readAt].trim())[1];
  const known = sha !== null && atCommit.exists(sha);
  if (sha && !known) out.push(finding('kickoff', `"## Cause": ${sha} is not a commit of this repository (the sources are looked up in it; push the branch that holds it)`, cause.first + readAt));
  const sourceLines = known ? (file) => atCommit.lineCount(sha, file) : count;
  if (cause) {
    let sources = 0;
    cause.lines.forEach((l, k) => {
      for (const m of l.matchAll(PATH_SOURCE)) {
        const [, file, from, to] = m;
        const cited = `${file}:${from}${to ? `-${to}` : ''}`;
        const total = sourceLines(file);
        if (total === null) out.push(finding('kickoff', `"## Cause" cites \`${cited}\`, which is not in ${known ? sha : 'the repository'}`, cause.first + k));
        else if (Number(from) < 1 || Number(to ?? from) > total) out.push(finding('kickoff', `"## Cause" cites \`${cited}\`, but ${file} has ${total} lines${known ? ` at ${sha}` : ''}`, cause.first + k));
        else sources++;
      }
      for (const m of l.matchAll(COMMAND_SOURCE)) {
        if (/→\s*\S/.test(l.slice(m.index + m[0].length))) sources++;
        else out.push(finding('kickoff', `"## Cause" names the command \`${m[1]}\` but quotes no output (write "→ <its output>" after it)`, cause.first + k));
      }
    });
    if (!sources) out.push(finding('kickoff', '"## Cause" names no source of the fact (`path:line` with a folder, or a `command` or query followed by "→ <its output>")', cause.first - 1));
    if (!cause.lines.some((l) => /^Fix: \S/.test(l))) out.push(finding('kickoff', '"## Cause" has no "Fix: <the change that removes the cause>" line', cause.first - 1));
  }
  return out;
}

/** A kickoff written from Sprint 93 on follows .claude/rules/kickoff-template.md. */
export function kickoffFindings(body, { task, lineCount: count = lineCount, atCommit = commitLines, grandfathered = CAUSE_GRANDFATHERED } = {}) {
  const out = [];
  const lines = body.split('\n');
  // The "## OWASP" section is a checklist with one line per required sheet; it does not count towards the length limit.
  const owaspStart = lines.findIndex((l) => l.trim() === '## OWASP');
  const owaspEnd = owaspStart < 0 ? -1 : lines.findIndex((l, i) => i > owaspStart && /^## /.test(l));
  // The "## Checklist D" record of checklist A16 is the last section; it does not count either.
  const recordStart = lines.findIndex((l) => l.trim() === '## Checklist D');
  const recordEnd = recordStart < 0 ? -1 : lines.findIndex((l, i) => i > recordStart && /^## /.test(l));
  const owaspLines = (owaspStart < 0 ? 0 : (owaspEnd < 0 ? lines.length : owaspEnd) - owaspStart)
    + (recordStart < 0 ? 0 : (recordEnd < 0 ? lines.length : recordEnd) - recordStart);
  if (lines.length - owaspLines > KICKOFF_MAX_LINES + 1) out.push(finding('kickoff', `${lines.length - owaspLines} lines > ${KICKOFF_MAX_LINES}, the "## OWASP" checklist and the "## Checklist D" record not counted (flow.md §1: split the task)`));
  if (!/^# Task \d+ — \S/.test(lines[0] ?? '')) out.push(finding('kickoff', 'first line must be "# Task <n> — <outcome>"', 1));
  let last = -1;
  // the text recorded on 2026-11-16, unchanged: written before the rule; any revision since is held to it
  const oldRule = grandfathered.has(task) && grandfathered.get(task) === kickoffHash(body);
  for (const s of KICKOFF_SECTIONS.filter((x) => !oldRule || !NEW_SECTIONS.has(x))) {
    const i = lines.findIndex((l) => l.trim() === s);
    if (i < 0) out.push(finding('kickoff', `missing section "${s}" (kickoff-template.md)`));
    else if (i < last) out.push(finding('kickoff', `section "${s}" is out of order`, i + 1));
    else last = i;
  }
  if (!oldRule) out.push(...causeFindings(lines, { lineCount: count, atCommit }));
  const ac = lines.findIndex((l) => l.trim() === '## Acceptance criteria');
  if (ac >= 0) {
    const end = lines.findIndex((l, i) => i > ac && l.startsWith('## '));
    const block = lines.slice(ac + 1, end < 0 ? undefined : end);
    if (!block.some((l) => /^- AC\d+\b/.test(l))) out.push(finding('kickoff', 'no "- AC<n>" acceptance criterion', ac + 1));
    for (const item of acceptanceCriteria(block, ac + 2)) {
      if (!AUTOMATED_TEST.test(item.text)) {
        out.push(finding('kickoff', `${item.id} names no automated test (a test file, or a command in backticks that exits non-zero on failure) — quality-gates.md §8`, item.line));
      }
    }
  }
  return out;
}

// Owner, 2026-11-19 (translated): "write reviews as separate files, and add links to these files in the kickoff". The
// kickoffs below hold reviews written inline before that day; that text stays as their record, and a later review of
// them is a linked file like any other.
export const INLINE_REVIEW_GRANDFATHERED = new Set(['926', '939', '945', '947', '948', '951', '952', '953', '964', '965', '967', '968', '970', '971', '974', '983']);

/** A kickoff's "## Review" holds only "- [Review <k> — <verdict>](…/docs/reviews/Task_<n>_Review_<k>.md)" lines, in order. */
export function reviewSectionFindings(body, task, grandfathered = INLINE_REVIEW_GRANDFATHERED) {
  const out = [];
  const lines = body.split('\n');
  const start = lines.findIndex((l) => l.trim() === '## Review');
  if (start < 0) return out;
  const want = `docs/reviews/Task_${task}_Review_<k>.md`;
  let last = 0;
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) {
    const text = lines[i].trim();
    if (!text) continue;
    const m = REVIEW_LINK.exec(text);
    if (!m || !text.startsWith('- [')) {
      if (!grandfathered.has(task)) out.push(finding('kickoff', `"## Review" holds only links: the review is written in ${want} and linked here as "- [Review <k> — <verdict>](../../${want})" (flow.md §3)`, i + 1));
      continue;
    }
    if (m[3] !== String(task)) { out.push(finding('kickoff', `"## Review" links a review of Task ${m[3]}: link ${want}`, i + 1)); continue; }
    if (Number(m[4]) <= last) out.push(finding('kickoff', `reviews are linked in order: Review ${m[4]} after Review ${last}`, i + 1));
    last = Math.max(last, Number(m[4]));
  }
  return out;
}

/** The kickoff of a task (open or archived), or null. */
export function kickoffOf(task, root = ROOT) {
  for (const dir of ['tasks/Sprints', 'tasks/Archive']) {
    let names;
    try { names = readdirSync(path.join(root, dir)); } catch { continue; }
    // A fixed pattern and a compared number: the task id never becomes part of a regular expression (CodeQL js/regex-injection).
    const name = names.find((n) => /^Sprint_\d+_kickoff_prompt_Task_\d+_.+\.md$/.test(n) && /_Task_(\d+)_/.exec(n)[1] === String(task));
    if (name) return readFileSync(path.join(root, dir, name), 'utf8');
  }
  return null;
}

/** A review file docs/reviews/Task_<n>_Review_<k>.md opens with "# Task <n> — Review <k>", has a verdict line, and is
 *  linked from the "## Review" of its task's kickoff. */
export function reviewFileFindings(rel, body, findKickoff = kickoffOf) {
  const m = REVIEW_FILE.exec(rel);
  if (!m) return [];
  const [, task, n] = m;
  const out = [];
  const lines = body.split('\n');
  if (lines[0]?.trim() !== `# Task ${task} — Review ${n}`) out.push(finding('review', `first line must be "# Task ${task} — Review ${n}"`, 1));
  if (!verdictsOf(lines).length) out.push(finding('review', 'no verdict line: "Review <k> of <tree> — APPROVED | APPROVED WITH NOTES | NEEDS REVISION" (secure-code-review.md §5)'));
  const kickoff = findKickoff(task);
  if (kickoff == null) out.push(finding('review', `no kickoff of Task ${task} in tasks/Sprints or tasks/Archive`));
  else if (!reviewLinks(kickoff).some((l) => l.path === rel)) out.push(finding('review', `not linked from the "## Review" of the Task ${task} kickoff`));
  return out;
}

/** Each "- AC<n>" item with its continuation lines. */
export function acceptanceCriteria(block, firstLine) {
  const items = [];
  block.forEach((l, i) => {
    const m = /^- (AC\d+)\b/.exec(l);
    if (m) items.push({ id: m[1], line: firstLine + i, text: l });
    else if (items.length && /^\s+\S/.test(l)) items[items.length - 1].text += ` ${l.trim()}`;
  });
  return items;
}

// An automated test: a test file (unit, component, node:test, integration, Story with a play function run by the
// Storybook test runner), or a command in backticks that runs a check and exits non-zero on failure.
export const AUTOMATED_TEST = /\.(test|spec)\.(ts|tsx|mts|mjs|js)\b|\.stories\.tsx\b[^.]*\bplay\b|`(?:npm [a-z]|npx |node |gh )[^`]+`/;

/** Structural SQL check: strings, quoted identifiers, dollar quotes, comments and parentheses are balanced. */
export function sqlStructure(sql, comments = null) {
  let depth = 0;
  let i = 0;
  const n = sql.length;
  const at = (k) => ({ line: lineOf(sql, k) });
  while (i < n) {
    const c = sql[i];
    const d = sql[i + 1];
    if (c === '-' && d === '-') { const e = sql.indexOf('\n', i); comments?.push({ pos: i, end: e < 0 ? n : e }); i = e < 0 ? n : e + 1; continue; }
    if (c === '/' && d === '*') {
      let nest = 1; const start = i; i += 2;
      while (i < n && nest > 0) { if (sql[i] === '/' && sql[i + 1] === '*') { nest++; i += 2; } else if (sql[i] === '*' && sql[i + 1] === '/') { nest--; i += 2; } else i++; }
      if (nest > 0) return { message: 'unterminated block comment', ...at(start) };
      comments?.push({ pos: start, end: i });
      continue;
    }
    if (c === "'" ) {
      const start = i; const escapes = /[eE]/.test(sql[i - 1] ?? '') && !/\w/.test(sql[i - 2] ?? ''); i++;
      while (i < n) { if (escapes && sql[i] === '\\') { i += 2; continue; } if (sql[i] === "'") { if (sql[i + 1] === "'") { i += 2; continue; } break; } i++; }
      if (i >= n) return { message: 'unterminated string literal', ...at(start) };
      i++; continue;
    }
    if (c === '"') { const e = sql.indexOf('"', i + 1); if (e < 0) return { message: 'unterminated quoted identifier', ...at(i) }; i = e + 1; continue; }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (m && !/[\w$]/.test(sql[i - 1] ?? '')) {
        const tag = m[0]; const e = sql.indexOf(tag, i + tag.length);
        if (e < 0) return { message: `unterminated dollar-quoted string ${tag}`, ...at(i) };
        i = e + tag.length; continue;
      }
    }
    if (c === '(') depth++;
    if (c === ')') { depth--; if (depth < 0) return { message: 'unbalanced ")"', ...at(i) }; }
    i++;
  }
  return depth === 0 ? null : { message: `${depth} unclosed "("`, line: lineOf(sql, n) };
}

/** The first Cyrillic word in a comment of a SQL file (a line or a block comment, read by sqlStructure, so a string, a quoted
 *  identifier or a dollar-quoted body is never a comment), or null: a comment is English (checklist A11); the
 *  Ukrainian a migration writes as data stays in its strings. */
export function sqlCommentCyrillic(sql) {
  const comments = [];
  sqlStructure(sql, comments);
  for (const r of comments) {
    const m = /\p{Script=Cyrillic}+/u.exec(sql.slice(r.pos, r.end));
    if (m) return { word: m[0], line: lineOf(sql, r.pos + m.index) };
  }
  return null;
}

/** Parses PowerShell files with the PowerShell parser (pwsh, else Windows PowerShell). Fails closed. */
export function checkPowerShell(entries) {
  if (!entries.length) return new Map();
  const shell = ['pwsh', 'powershell'].find((s) => spawnSync(s, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8', windowsHide: true }).status === 0);
  const result = new Map();
  if (!shell) { for (const e of entries) result.set(e.rel, [finding('powershell', 'no PowerShell available to parse this file')]); return result; }
  const script = `$ErrorActionPreference='Stop'; $paths = [Console]::In.ReadToEnd() | ConvertFrom-Json; $out=@{}; foreach ($p in $paths) { $t=$null; $e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($p, [ref]$t, [ref]$e); $out[$p] = @($e | ForEach-Object { @{ line = $_.Extent.StartLineNumber; message = $_.Message } }) }; $out | ConvertTo-Json -Depth 4 -Compress`;
  const r = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { input: JSON.stringify(entries.map((e) => e.abs)), encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
  let parsed = {};
  try { parsed = JSON.parse(r.stdout || '{}'); } catch { /* fall through */ }
  for (const e of entries) {
    const errs = parsed[e.abs];
    if (errs === undefined) result.set(e.rel, [finding('powershell', `parser did not answer (${(r.stderr || '').trim().slice(0, 200)})`)]);
    else result.set(e.rel, [].concat(errs).filter(Boolean).map((x) => finding('powershell', x.message, x.line)));
  }
  return result;
}

/** A shell script: a .sh file, or any file whose first line is a sh/bash shebang. */
export const isShellScript = (rel, body) => /\.sh$/i.test(rel) || /^#!\s*\/(?:usr\/)?bin\/(?:env\s+)?(?:ba)?sh\b/.test(body);

/** Parses shell scripts with `bash -n` (syntax only, nothing runs). Fails closed when no bash is available. */
export function checkShell(entries) {
  const result = new Map();
  if (!entries.length) return result;
  // On Windows a hook process often has no bash on PATH; Git for Windows ships one next to git.exe.
  const candidates = ['bash'];
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
      if (base) candidates.push(path.join(base, 'Git', 'bin', 'bash.exe'), path.join(base, 'Git', 'usr', 'bin', 'bash.exe'));
    }
  }
  const bash = candidates.find((c) => (c === 'bash' || existsSync(c)) && spawnSync(c, ['-c', 'exit 0'], { encoding: 'utf8', windowsHide: true }).status === 0);
  for (const e of entries) {
    if (!bash) { result.set(e.rel, [finding('shell', 'no bash available to parse this file')]); continue; }
    const r = spawnSync(bash, ['-n', e.abs], { encoding: 'utf8', windowsHide: true });
    result.set(e.rel, r.status === 0 ? [] : [finding('shell', (r.stderr || '').trim().split('\n')[0] || `bash -n exit ${r.status}`)]);
  }
  return result;
}

function git(args, cwd = ROOT) {
  const r = spawnSync('git', args, { cwd, encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.toString().trim()}`);
  return r.stdout;
}
const zlist = (buf) => buf.toString('utf8').split('\0').filter(Boolean);

export function selectFiles(argv, root = ROOT) {
  if (argv.includes('--all')) {
    return [...new Set([...zlist(git(['ls-files', '-z'], root)), ...zlist(git(['ls-files', '-z', '--others', '--exclude-standard'], root)), ...internalFiles(root)])]
      .filter((f) => existsSync(path.join(root, f))).map((rel) => ({ rel }));
  }
  if (argv.includes('--staged')) {
    return zlist(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], root)).map((rel) => ({ rel, staged: true }));
  }
  if (argv.includes('--worktree')) {
    const tracked = zlist(git(['diff', 'HEAD', '--name-only', '--diff-filter=ACMR', '-z'], root));
    const untracked = zlist(git(['ls-files', '-z', '--others', '--exclude-standard'], root));
    return [...new Set([...tracked, ...untracked])].filter((f) => existsSync(path.join(root, f))).map((rel) => ({ rel }));
  }
  const ci = argv.indexOf('--changed');
  if (ci >= 0) {
    const base = argv[ci + 1];
    if (!base) throw new Error('--changed needs a base ref');
    return zlist(git(['diff', '--name-only', '--diff-filter=ACMR', '-z', `${base}...HEAD`], root)).filter((f) => existsSync(path.join(root, f))).map((rel) => ({ rel }));
  }
  const given = argv.includes('--stdin-list') ? readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean) : argv.filter((a) => !a.startsWith('--'));
  const named = given
    .map((p) => path.relative(root, path.resolve(root, p)).split(path.sep).join('/'))
    .filter((rel) => rel && !rel.startsWith('../') && !path.isAbsolute(rel));
  if (!named.length) return [];
  // Git-ignored paths never reach the repository (.env.local, build output); .gitignore itself is a tracked file. An
  // internal file is ignored by the public repository and still checked (Task 1115).
  const r = spawnSync('git', ['check-ignore', '-z', '--stdin'], { cwd: root, input: named.join('\0'), encoding: 'utf8', windowsHide: true });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${(r.stderr || '').trim()}`);
  const ignored = new Set((r.stdout || '').split('\0').filter(Boolean));
  const internal = named.some((rel) => ignored.has(rel) && isInternalPath(rel)) ? new Set(internalFiles(root)) : new Set();
  return named.filter((rel) => !ignored.has(rel) || internal.has(rel)).map((rel) => ({ rel }));
}

/** `internal-path` (Task 1115, T2): each of `rels` that is an internal path in the public index (`git ls-files`, which
 *  holds every staged entry) is a finding; the local repository alone records those files. */
export function internalPathFindings(rels, root = ROOT) {
  const indexed = new Set(zlist(git(['ls-files', '-z', '--', ...INTERNAL_PATHS], root)));
  const out = new Map();
  for (const rel of rels) {
    if (indexed.has(rel)) out.set(rel, finding('internal-path', `an internal path in the public repository's index: remove it from the index (git rm --cached) and record it in the local repository (.claude/rules/project-facts.md)`));
  }
  return out;
}

/** The bytes of a regular file, or null. One file descriptor serves the type check and the read, so the file cannot be
 *  swapped between them (CodeQL js/file-system-race). */
export function readRegularFile(abs) {
  let fd;
  try {
    fd = openSync(abs, 'r');
    return fstatSync(fd).isFile() ? readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function run(argv) {
  const files = selectFiles(argv);
  const internal = internalPathFindings(files.map((f) => f.rel));
  const findings = new Map();
  const ps1 = [];
  const sh = [];
  let tmp;
  for (const f of files) {
    const abs = path.join(ROOT, f.rel);
    let buf;
    if (f.staged) buf = git(['show', `:${f.rel}`]);
    else buf = readRegularFile(abs);
    if (!buf) { findings.set(f.rel, [finding('missing', 'file does not exist')]); continue; }
    const list = [...(internal.has(f.rel) ? [internal.get(f.rel)] : []), ...checkFile(f.rel, buf, { exists: existsFor(f.rel) })];
    // The staged version is what will be committed, so for --staged the parsers read a copy of it.
    const parseable = (ext) => {
      if (!f.staged) return abs;
      tmp ??= mkdtempSync(path.join(os.tmpdir(), 'check-files-'));
      const copy = path.join(tmp, `${ps1.length + sh.length}${ext}`);
      writeFileSync(copy, buf);
      return copy;
    };
    if (path.extname(f.rel).toLowerCase() === '.ps1') ps1.push({ rel: f.rel, abs: parseable('.ps1') });
    else if (!MAGIC[path.extname(f.rel).toLowerCase()] && isShellScript(f.rel, buf.subarray(0, 64).toString('utf8'))) sh.push({ rel: f.rel, abs: parseable('.sh') });
    if (list.length) findings.set(f.rel, list);
  }
  try {
    for (const [rel, list] of [...checkPowerShell(ps1), ...checkShell(sh)]) if (list.length) findings.set(rel, [...(findings.get(rel) ?? []), ...list]);
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
  return { checked: files.length, findings };
}

if (isEntryPoint(import.meta.url)) {
  let result;
  try {
    result = run(process.argv.slice(2));
  } catch (e) {
    console.error(`check-files could not run: ${e.message}`);
    process.exit(2);
  }
  const total = [...result.findings.values()].reduce((n, l) => n + l.length, 0);
  for (const [rel, list] of result.findings) for (const f of list) console.error(`${rel}${f.line ? `:${f.line}` : ''}  [${f.rule}]  ${f.message}`);
  console.log(`check-files: ${result.checked} file(s) checked, ${total} finding(s) in ${result.findings.size} file(s)`);
  process.exit(total ? 1 : 0);
}
