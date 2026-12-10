#!/usr/bin/env node
// The CI secrets check (Task 1187): every secret GitHub holds for CI is in one record (docs/security/ci-secrets.json,
// internal) with its readers and its rotation date; this check holds the record against the workflows and the calendar.
// Run at every Claude Code session start by `owasp.mjs session` (the orchestrator reads the findings and hands the owner
// the commands) and by hand:
//
//   node scripts/quality/ci-secrets-rotation.mjs [--json] [--record <file>]
//
// One line per finding; exit 1 when any finding is a fail, 0 otherwise, 2 when the arguments or the record cannot be
// read. The record holds no value (GitHub never returns one); a message names the secret, its store, a date and the
// action, never the record's free text, and a refusal names the entry only.
// OWASP CI/CD Security: "Avoid storing high-value, long-term, or widely scoped credentials in CI/CD variables" (a recorded
// secret no workflow reads fails: hand the owner its deletion); "Establish a defined rotation schedule for secrets
// maintained within CI/CD tooling." (rotatedOn + rotateEveryDays, an earlier expiresOn, or replacedBy.on: warn warnDays
// before, fail after). LLM Prompt Injection Prevention: every text field is a fixed character class of bounded length.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from '../lib/entry-point.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RECORD = 'docs/security/ci-secrets.json';
export const WORKFLOWS = '.github/workflows';
const DAY = 86_400_000;
const NAME = /^[A-Z0-9_]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TEXT = /^[A-Za-z0-9 .,:;()/'_=@-]+$/;
const TEXT_MAX = 160;
const STORE = /^(?:repository|environment:[A-Za-z0-9_.-]{1,64})$/;
const TASK = /^\d{1,6}$/;
const TOP_KEYS = new Set(['rotateEveryDays', 'warnDays', 'secrets', 'removed']);
const ENTRY_KEYS = new Set(['name', 'store', 'kind', 'readBy', 'rotatedOn', 'expiresOn', 'rotate', 'replacedBy']);
const REMOVED_KEYS = new Set(['name', 'store', 'on']);
// GITHUB_TOKEN is the job's own token, issued by GitHub per run; no store holds it.
const GITHUB_OWN = new Set(['GITHUB_TOKEN']);
// `secrets.NAME` or `secrets['NAME']` as the expression context: not the end of a word, a path or a step id
// (`check-browser-secrets.mjs`, `steps.browser-secrets.outcome`); one alternation of disjoint branches, no nested quantifier.
const SECRET_REF = /(?<![\w.\-/])secrets(?:\.([A-Za-z_][A-Za-z0-9_]{0,99})|\[\s*'([A-Za-z_][A-Za-z0-9_]{0,99})'\s*\])/g;
// Inside an expression `${{ … }}`, every use of the secrets context; one that is not a literal name above
// (`toJSON(secrets)`, `secrets[matrix.key]`) reads a secret the record cannot name: DYNAMIC. Matched over the whole file
// text, lazy and bounded, so it ends at the first `}}`: a brace inside (`format('{0}', …)`) or a line break does not hide it.
const EXPRESSION = /\$\{\{([\s\S]{0,2000}?)\}\}/g;
const SECRET_CONTEXT = /(?<![\w.\-/])secrets\b/g;
export const DYNAMIC = '*';

/** A refusal of the record: its message names the entry only, never a field's text. */
export class RecordError extends Error {}

/** Every secret a workflow reads, as { name, at: 'path:line' }, in file and line order. */
export function workflowSecrets(files) {
  const out = [];
  for (const f of files) {
    const text = String(f.text);
    // The line of each computed read: the line where its expression starts.
    const dynamic = new Set();
    for (const m of text.matchAll(EXPRESSION)) {
      const expr = m[1];
      if ((expr.match(SECRET_CONTEXT) ?? []).length > (expr.match(SECRET_REF) ?? []).length) {
        dynamic.add(text.slice(0, m.index).split('\n').length);
      }
    }
    text.split(/\r?\n/).forEach((line, i) => {
      const at = `${f.path}:${i + 1}`;
      if (dynamic.has(i + 1)) out.push({ name: DYNAMIC, at });
      for (const m of line.matchAll(SECRET_REF)) {
        const name = (m[1] ?? m[2]).toUpperCase();
        if (!GITHUB_OWN.has(name)) out.push({ name, at });
      }
    });
  }
  return out;
}

/** The workflow files of a working tree, as { path, text } with a forward-slash repository path. */
export function workflowFiles(root = ROOT) {
  const dir = path.join(root, WORKFLOWS);
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()
    .map((f) => ({ path: `${WORKFLOWS}/${f}`, text: readFileSync(path.join(dir, f), 'utf8') }));
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// A calendar day that exists: 2027-02-30 parses to NaN or to another day, and is refused either way.
const isDate = (v) => {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};
// The length first, then one anchored class: the pattern never sees more than TEXT_MAX characters.
const isText = (v) => typeof v === 'string' && v.length <= TEXT_MAX && TEXT.test(v);

/** The record, validated; throws RecordError naming the entry on any key, name, date or text outside the allowlist. */
export function readRecord(text) {
  let r;
  try { r = JSON.parse(text); } catch { throw new RecordError('the record is not JSON'); }
  if (!isObject(r)) throw new RecordError('the record is not an object');
  if (Object.keys(r).some((k) => !TOP_KEYS.has(k))) throw new RecordError('the record has an unknown key');
  for (const k of ['rotateEveryDays', 'warnDays']) {
    if (!Number.isInteger(r[k]) || r[k] < 1 || r[k] > 3650) throw new RecordError(`${k} must be a whole number of days, 1 to 3650`);
  }
  if (!Array.isArray(r.secrets)) throw new RecordError('secrets must be a list');
  if (r.removed !== undefined && !Array.isArray(r.removed)) throw new RecordError('removed must be a list');
  const seen = new Set();
  const check = (list, label, keys, fields) => list.forEach((e, i) => {
    const who = `${label} ${i + 1}${isObject(e) && typeof e.name === 'string' && NAME.test(e.name) ? ` (${e.name})` : ''}`;
    const fail = (why) => { throw new RecordError(`${who}: ${why}`); };
    if (!isObject(e)) fail('not an object');
    if (Object.keys(e).some((k) => !keys.has(k))) fail('an unknown key');
    if (typeof e.name !== 'string' || !NAME.test(e.name)) fail(`the name must match ${NAME}`);
    if (typeof e.store !== 'string' || !STORE.test(e.store)) fail('store must be repository or environment:<name>');
    fields(e, fail);
    if (label === 'entry') {
      if (seen.has(`${e.store} ${e.name}`)) fail(`recorded twice in ${e.store}`);
      seen.add(`${e.store} ${e.name}`);
    }
  });
  check(r.secrets, 'entry', ENTRY_KEYS, (e, fail) => {
    for (const k of ['kind', 'rotate']) if (!isText(e[k])) fail(`${k} is not allowed text`);
    if (!Array.isArray(e.readBy) || e.readBy.length > 64 || !e.readBy.every(isText)) fail('readBy is not allowed text');
    if (!isDate(e.rotatedOn)) fail('rotatedOn is not a date');
    if (e.expiresOn !== undefined && !isDate(e.expiresOn)) fail('expiresOn is not a date');
    if (e.replacedBy !== undefined) {
      if (!isObject(e.replacedBy) || Object.keys(e.replacedBy).some((k) => k !== 'task' && k !== 'on')) fail('replacedBy must be { task, on }');
      if (typeof e.replacedBy.task !== 'string' || !TASK.test(e.replacedBy.task)) fail('replacedBy.task is not a task number');
      if (!isDate(e.replacedBy.on)) fail('replacedBy.on is not a date');
    }
  });
  check(r.removed ?? [], 'removed', REMOVED_KEYS, (e, fail) => { if (!isDate(e.on)) fail('on is not a date'); });
  return { ...r, removed: r.removed ?? [] };
}

const dayOf = (iso) => Date.parse(`${iso}T00:00:00Z`) / DAY;
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

/** What the record needs, as { level: 'fail' | 'warn', name, message }: the workflows against the record, then the dates. */
export function assess(record, secrets, now = Date.now()) {
  const out = [];
  const add = (level, name, message) => out.push({ level, name, message });
  const recorded = new Map(record.secrets.map((e) => [e.name, e]));
  const removed = new Map((record.removed ?? []).map((e) => [e.name, e]));
  const readers = new Map();
  for (const s of secrets) readers.set(s.name, [...(readers.get(s.name) ?? []), s.at]);
  for (const [name, at] of readers) {
    if (recorded.has(name)) continue;
    if (name === DYNAMIC) { add('fail', name, `a workflow reads secrets by a computed name at ${at.join(', ')}: name each secret`); continue; }
    const gone = removed.get(name);
    if (gone) add('fail', name, `${name} (${gone.store}): removed on ${gone.on}, read again at ${at.join(', ')}: record it or take the reader out`);
    else add('fail', name, `${name} is read at ${at.join(', ')} and is not in the record: record it`);
  }
  const today = Math.floor(now / DAY);
  for (const e of record.secrets) {
    const who = `${e.name} (${e.store})`;
    if (!readers.has(e.name)) add('fail', e.name, `${who}: unused: hand the owner its deletion`);
    const none = /^none\b/.test(e.rotate);
    if (none && !/^none:\s*\S/.test(e.rotate)) { add('fail', e.name, `${who}: rotate none needs its reason`); continue; }
    let due = e.replacedBy ? dayOf(e.replacedBy.on) : none ? null : dayOf(e.rotatedOn) + record.rotateEveryDays;
    if (e.expiresOn && (due === null || dayOf(e.expiresOn) < due)) due = dayOf(e.expiresOn);
    if (due === null || today < due - record.warnDays) continue;
    const what = e.replacedBy ? `Task ${e.replacedBy.task} replaces ${e.name} by ${isoOf(due)}` : `rotate ${e.name} by ${isoOf(due)}`;
    if (today > due) add('fail', e.name, `${who}: ${what}: late: hand the owner the commands today`);
    else add('warn', e.name, `${who}: ${what}: hand the owner the commands`);
  }
  return out;
}

function main(argv) {
  let file = path.join(ROOT, RECORD);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') continue;
    if (argv[i] === '--record' && argv[i + 1]) { file = path.resolve(argv[i + 1]); i += 1; continue; }
    console.error('usage: ci-secrets-rotation.mjs [--json] [--record <file>]');
    return 2;
  }
  let record;
  try {
    record = readRecord(readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`ci-secrets-rotation: ${e instanceof RecordError ? e.message : `the record could not be read (${e?.code ?? 'error'})`}`);
    return 2;
  }
  const findings = assess(record, workflowSecrets(workflowFiles(ROOT)));
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ findings })}\n`);
  } else {
    for (const f of findings) console.log(`${f.level} ${f.message}`);
    const n = (l) => findings.filter((f) => f.level === l).length;
    console.log(`ci-secrets-rotation: ${record.secrets.length} recorded, ${n('fail')} fail, ${n('warn')} warn`);
  }
  return findings.some((f) => f.level === 'fail') ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
