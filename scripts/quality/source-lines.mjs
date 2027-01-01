// node scripts/quality/source-lines.mjs <kickoff, report or review file> ...
// Every technical choice, finding and revision item stands on a sentence of the documentation, copied word for word, and
// this script looks that sentence up in the source it names (owner, 2026-12-17: the gate of checklist A3). A record that
// names a page nobody opened fails here: its quote is not in the page.
//
//   - S<n> — <the choice or finding> — "<the sentence, word for word>" — <path:line, path:from-to or https URL>
//
// Held by the form (recordProblems, also run by check-files.mjs): every record "## Checklist D", "## Checklist I" or
// "## Checklist V" has source lines under its item 0, a handoff's "## Checklist H" under its item H3, and a source line
// counts only there; the "Fix:" line of a kickoff, each revision item `R<k>-<n>` and each finding (`- **F<n>`, or `F<n> — `
// in the template of secure-code-review.md §4) names its source as (S<n>). Held by the lookup (quoteProblem, only here, because it reads the network):
// the quote stands in the cited lines of the file or in the page. Not held: whether the sentence supports the choice; the
// reviewer reads that. Exit 0: every quote found. Exit 1: a finding, a page that could not be read included. Exit 2: no file.
import { lookup as dnsLookup } from 'node:dns';
import { readFileSync, realpathSync } from 'node:fs';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { MIN_QUOTE_WORDS, ROOT, normalise } from './owasp.mjs';

/** The sites a source may be read from: the vendors' own documentation and the standards. A host, or a host with the
 *  account whose repository holds the pages. Another site is added here, in a change the owner reads. */
export const DOC_SITES = [
  'cheatsheetseries.owasp.org', 'owasp.org', 'www.rfc-editor.org', 'datatracker.ietf.org', 'www.w3.org', 'w3c.github.io', 'pubs.opengroup.org', 'slsa.dev', 'cwe.mitre.org',
  'developer.mozilla.org', 'nodejs.org', 'www.typescriptlang.org', 'react.dev', 'nextjs.org', 'next-intl.dev', 'mantine.dev', 'tailwindcss.com', 'storybook.js.org', 'vitest.dev', 'vite.dev',
  'playwright.dev', 'eslint.org', 'typescript-eslint.io', 'docs.npmjs.com', 'rollupjs.org', 'zod.dev', 'supabase.com', 'www.postgresql.org', 'docs.postgrest.org', 'vercel.com', 'upstash.com',
  'redis.io', 'resend.com', 'cloudinary.com', 'developers.cloudflare.com', 'developers.google.com', 'web.dev', 'docs.github.com', 'codeql.github.com', 'docs.zizmor.sh', 'git-scm.com',
  'www.gnu.org', 'learn.microsoft.com', 'code.claude.com', 'platform.claude.com',
  // Docker's own documentation: the local Supabase stack and its published ports rest on it (owner, 2026-12-23, translated:
  // "this is a technical question, which you must execute according to the documentation, the development latest best practices, the security latest best practices")
  'docs.docker.com',
  // Owner, 2026-12-19 (translated), Task 1233's design: "Add the three sites" — the link-preview documentation of Meta, the Open Graph protocol and LinkedIn
  'developers.facebook.com', 'ogp.me', 'www.linkedin.com',
  'raw.githubusercontent.com/OWASP/', 'raw.githubusercontent.com/nodejs/', 'raw.githubusercontent.com/mdn/', 'raw.githubusercontent.com/npm/', 'raw.githubusercontent.com/github/',
  'raw.githubusercontent.com/MicrosoftDocs/', 'raw.githubusercontent.com/vercel/', 'raw.githubusercontent.com/supabase/', 'raw.githubusercontent.com/eslint/', 'raw.githubusercontent.com/vitest-dev/',
  // Owner, 2026-12-27, the question tool: "Add to Revision 1 of Task 1256" (translated) — the project reports its errors through Sentry, and its pages could not be a source
  'docs.sentry.io',
  // systemd's manual and source at a release tag: the DNS check of the CI jobs rests on them (run 52535456802, 2026-12-30)
  'raw.githubusercontent.com/systemd/',
];
const PAGE_TIMEOUT_MS = 30_000;
const PAGE_MAX_BYTES = 20 * 1024 * 1024;
/** How many lines after a single cited line a quote may run on: prose is wrapped. */
const WRAPPED_LINES = 6;
/** The records a role writes: the heading, and the item whose source lines stand under it (`H3` holds the commands of a handoff). */
const RECORDS = {
  D: { heading: '## Checklist D', item: 'D0' },
  I: { heading: '## Checklist I', item: 'I0' },
  V: { heading: '## Checklist V', item: 'V0' },
  H: { heading: '## Checklist H', item: 'H3' },
};
const finding = (message, line) => ({ rule: 'source-line', message, line });

/** The source lines of a text: { id, choice, quote, source, line }, or { id, line, broken } for one not in the form. */
export function sourceLines(body) {
  const out = [];
  String(body).split(/\r?\n/).forEach((text, i) => {
    const head = /^\s*- (S\d+)\b/.exec(text);
    if (!head) return;
    const open = text.indexOf(' — "');
    const close = text.lastIndexOf('" — ');
    const choice = text.slice(head[0].length, Math.max(open, 0)).replace(/^ — /, '').trim();
    const quote = close > open + 3 ? text.slice(open + 4, close) : '';
    const source = close > 0 ? text.slice(close + 4).trim().replace(/^`(.*)`$/, '$1') : '';
    const broken = open < 0 || !choice || !quote || !source || /\s/.test(source);
    out.push(broken ? { id: head[1], line: i + 1, broken: true } : { id: head[1], choice, quote, source, line: i + 1 });
  });
  return out;
}

/** The blocks of a text that start at a line `start` matches; a block takes the lines after it for as long as `continues` holds. */
function blocks(lines, start, continues) {
  const out = [];
  let open = null;
  lines.forEach((text, i) => {
    const m = start.exec(text);
    if (m) {
      open = { id: m[1], line: i + 1, text };
      out.push(open);
    } else if (open && continues(text, open)) open.text += ` ${text.trim()}`;
    else open = null;
  });
  return out;
}

/** The "Fix:" of the template wraps onto unindented lines: it runs to the next empty line or heading (`.claude/rules/kickoff-template.md`). */
const fixLines = (text) => text.trim() !== '' && !/^#{1,6}\s/.test(text);
/** A finding and a revision item wrap onto indented lines and end at the next line that is not one. */
const indentedLines = (text) => /^\s+\S/.test(text);
/** A finding in the template of `.claude/rules/secure-code-review.md` §4 (`F<n> — <title>`, then its fields) runs to the next
 *  empty line or heading; one under a `### F<n> — ` heading is a section, and runs to the next heading. */
const findingLines = (text, open) => (/^#{1,6}\s/.test(open.text) ? !/^#{1,6}\s/.test(text) : fixLines(text));

/** What the form of a record lacks: its source lines, a line not in the form, a choice or finding that names no source. */
export function recordProblems(body) {
  const lines = String(body).split(/\r?\n/);
  const out = [];
  // A report holds one record for each revision, each under its own heading (`.claude/rules/checklists/execute.md`).
  const records = lines.flatMap((l, start) => Object.entries(RECORDS).filter(([, r]) => l.trim().startsWith(r.heading)).map(([letter, r]) => ({ letter, ...r, start })));
  if (!records.length) out.push(finding('holds no "## Checklist D", "## Checklist I", "## Checklist V" or "## Checklist H" record (checklist A16)'));
  const cited = sourceLines(body);
  // A source line counts only where it stands: under the item of a record, up to that record's next item (CLAUDE.md A3.2).
  const ranges = [];
  for (const { letter, heading, item: id, start } of records) {
    const next = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
    const end = next < 0 ? lines.length : next;
    const item = lines.findIndex((l, i) => i > start && i < end && new RegExp(`^- ${id}\\b`).test(l));
    const after = lines.findIndex((l, i) => i > item && i < end && new RegExp(`^- ${letter}\\d`).test(l));
    const stop = after < 0 ? end : after;
    if (item >= 0) ranges.push([item + 1, stop]);
    if (item < 0 || !cited.some((s) => s.line > item + 1 && s.line <= stop)) out.push(finding(`"${heading}" has no source line under ${id}: "- S1 — <the choice> — "<the sentence, word for word>" — <path:line or URL>" (checklist A3)`, (item < 0 ? start : item) + 1));
  }
  const standing = cited.filter((s) => ranges.some(([from, to]) => s.line > from && s.line <= to));
  const items = [...new Set(records.map((r) => r.item))].join(', ') || 'D0, I0, V0 or H3';
  for (const s of cited) {
    if (!standing.includes(s)) out.push(finding(`${s.id} stands outside the source lines of its record: put it under ${items} (checklist A3)`, s.line));
    if (s.broken) out.push(finding(`${s.id} is not in the form "- ${s.id} — <the choice> — "<the sentence, word for word>" — <path:line or URL>"`, s.line));
    else if (s.quote.trim().split(/\s+/).length < MIN_QUOTE_WORDS) out.push(finding(`${s.id} quotes fewer than ${MIN_QUOTE_WORDS} words: copy the whole sentence`, s.line));
  }
  const ids = new Set(standing.map((s) => s.id));
  const choices = [
    ...blocks(lines, /^(Fix): /, fixLines),
    ...blocks(lines, /^- (R\d+-\d+)\b/, indentedLines),
    ...blocks(lines, /^- \*\*(F\d+)\b/, indentedLines),
    // `- F<n> (High, …` is a list item with the severity of the §4 template right after the id; `- F1 is fixed: …` is a fact.
    ...blocks(lines, /^- (F\d+) \((?:Critical|High|Medium|Low)\b/, indentedLines),
    // `- F<n> Medium — …` is the same item with the severity and no parentheses; the dash after the severity is what makes it one.
    ...blocks(lines, /^- (F\d+) (?:Critical|High|Medium|Low) — /, indentedLines),
    ...blocks(lines, /^(?:#{1,6} )?(F\d+) — /, findingLines),
  ];
  for (const c of choices) {
    // The rule asks for "(S<n>)": only a parenthesis that starts with the ids names them (CLAUDE.md, A3 gate).
    const named = [...c.text.matchAll(/\((S\d+(?:,\s*S\d+)*)[):,]/g)].flatMap((m) => m[1].split(',').map((id) => id.trim()));
    if (!named.length) out.push(finding(`${c.id} names no source line: add (S<n>)`, c.line));
    for (const n of named) if (!ids.has(n)) out.push(finding(`${c.id} names ${n}, which is no source line of this file`, c.line));
  }
  return out;
}

/** Whether a URL is a page of DOC_SITES, read over HTTPS with no name, password or port in it. */
export function allowedPage(source) {
  let url;
  try { url = new URL(source); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  return DOC_SITES.some((site) => (site.includes('/') ? `${url.hostname}${url.pathname}`.startsWith(site) : url.hostname === site));
}

/** The addresses a documentation host must not resolve to: the minimum ranges of the OWASP Server Side Request Forgery
 *  Prevention sheet, "Deny-list (Last Resort)". One list for each family: a block list matches an IPv4 address against
 *  the rule `::ffff:0:0/96` too, so in one list that rule would refuse every address. An IPv4-mapped IPv6 address is
 *  inside `::ffff:0:0/96`, so it is refused whole. */
const SPECIAL_V4 = new BlockList();
const SPECIAL_V6 = new BlockList();
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 4]]) SPECIAL_V4.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [['::1', 128], ['::', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48]]) SPECIAL_V6.addSubnet(network, prefix, 'ipv6');
const isSpecial = ({ address }) => (isIP(address) === 6 ? SPECIAL_V6.check(address, 'ipv6') : isIP(address) !== 4 || SPECIAL_V4.check(address, 'ipv4'));

/** The `lookup` of a request: it asks `resolve` (dns.lookup) for every address of the host and refuses the name when any of
 *  them is special-purpose; the addresses it hands on are the ones the connection uses, so no second lookup can differ.
 *  `net.connect` calls it with `all: true` when it tries every address, and without it for one address and its family. */
export function safeLookup(resolve = dnsLookup) {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      const bad = addresses.find(isSpecial);
      if (bad) return callback(new Error(`${hostname} resolves to ${bad.address}, a special-purpose address (OWASP Server Side Request Forgery Prevention)`));
      if (!addresses.length) return callback(new Error(`${hostname} resolves to no address`));
      return options?.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

/** The request of a page: `https.request` with the checking lookup, answering what `pageText` reads of a `fetch` response.
 *  A redirect is refused, not followed: it could leave DOC_SITES. */
export function secureGet(lookup = safeLookup(), request = https.request) {
  return (url, { signal, headers }) => new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET', headers, signal, lookup }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.destroy();
        reject(new Error('unexpected redirect'));
        return;
      }
      const ok = status >= 200 && status <= 299;
      if (!ok) res.destroy();
      resolve({ ok, status, headers: { get: (name) => res.headers[name.toLowerCase()] ?? null }, body: res });
    });
    req.on('error', reject);
    req.end();
  });
}

/** The text of a page: what its HTML shows, parsed without running its scripts, or the text as it was sent. */
export async function pageText(url, get = secureGet()) {
  // A redirect is refused, not followed: it could leave DOC_SITES (OWASP Server Side Request Forgery Prevention).
  const r = await get(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), headers: { 'user-agent': 'source-lines', accept: 'text/html, text/markdown, text/plain' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = r.headers.get('content-type') ?? '';
  if (!/^text\//i.test(type)) throw new Error(`the page is "${type}", not text`);
  const parts = [];
  let size = 0;
  for await (const part of r.body) {
    size += part.length;
    if (size > PAGE_MAX_BYTES) throw new Error(`the page is longer than ${PAGE_MAX_BYTES} bytes`);
    parts.push(part);
  }
  const text = Buffer.concat(parts).toString('utf8');
  if (!/^text\/html/i.test(type)) return text;
  const { JSDOM } = await import('jsdom');
  const { document } = new JSDOM(text).window;
  for (const e of document.querySelectorAll('script, style, template')) e.remove();
  return document.body.textContent;
}

/** The cited lines of a file of the project, or null: outside the project, an environment file, or no such file. */
export function citedText(source, root = ROOT) {
  const m = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(source);
  let text;
  try {
    const file = realpathSync(path.resolve(root, m[1]));
    const inside = path.relative(realpathSync(root), file);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || path.basename(file).toLowerCase().startsWith('.env')) return null;
    text = readFileSync(file, 'utf8');
  } catch { return null; }
  if (!m[2]) return text;
  const from = Number(m[2]);
  return text.split(/\r?\n/).slice(Math.max(from - 1, 0), m[3] ? Number(m[3]) : from + WRAPPED_LINES).join('\n');
}

/** Why the quote of a source line does not stand in its source, or null when it does. */
export async function quoteProblem(s, { root = ROOT, get, pages = new Map() } = {}) {
  let text;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s.source)) {
    if (!allowedPage(s.source)) return `${s.id}: ${s.source} is not an https page of the documentation sites in scripts/quality/source-lines.mjs (DOC_SITES)`;
    const address = s.source.split('#')[0];
    if (!pages.has(address)) pages.set(address, pageText(address, get).then((t) => ({ t }), (e) => ({ error: e.cause?.message ?? e.message })));
    const page = await pages.get(address);
    if (page.error) return `${s.id}: ${address} could not be read (${page.error}), so the quote is not confirmed; a page that moved is cited at its new address`;
    text = page.t;
  } else {
    text = citedText(s.source, root);
    if (text === null) return `${s.id}: ${s.source} is not a file of the project that may be read`;
  }
  const quote = normalise(s.quote);
  return quote && normalise(text).includes(quote) ? null : `${s.id}: the quote is not in ${s.source}: "${s.quote.slice(0, 80)}"`;
}

/** Every finding of one file: its form, then each quote looked up. */
export async function fileProblems(body, options = {}) {
  const out = recordProblems(body);
  const cited = sourceLines(body).filter((s) => !s.broken);
  const pages = options.pages ?? new Map();
  for (const s of cited) {
    const why = await quoteProblem(s, { ...options, pages });
    if (why) out.push(finding(why, s.line));
  }
  return { cited: cited.length, findings: out };
}

if (isEntryPoint(import.meta.url)) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('usage: node scripts/quality/source-lines.mjs <kickoff, report or review file> ...');
    process.exit(2);
  }
  const pages = new Map();
  let quotes = 0;
  let total = 0;
  for (const file of files) {
    let result;
    try { result = await fileProblems(readFileSync(path.resolve(ROOT, file), 'utf8'), { pages }); } catch (e) { result = { cited: 0, findings: [finding(`could not be read: ${e.message}`)] }; }
    quotes += result.cited;
    total += result.findings.length;
    for (const f of result.findings) console.error(`${file}${f.line ? `:${f.line}` : ''}  [${f.rule}]  ${f.message}`);
  }
  console.log(`source-lines: ${files.length} file(s), ${quotes} source line(s) looked up, ${total} finding(s)`);
  process.exitCode = total ? 1 : 0;
}
