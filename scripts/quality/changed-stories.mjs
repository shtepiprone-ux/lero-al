#!/usr/bin/env node
// The changed Stories of a task (Task 1280; owner, 2027-01-01, translated: the implementer runs the changed Stories at the
// end of the task and the task is not done until the run is green; the reviewer reads the result and runs no Story again).
//
//   node scripts/quality/changed-stories.mjs --base <commit> [--url=http://localhost:6006]   the implementer: opens them
//   node scripts/quality/changed-stories.mjs --base <commit> --verify                        both roles: opens no Story
//
// Which Stories, decided here and never by hand: from each changed module of `src/`, `messages/` up the static imports to
// the first level a Story file imports. A module every Story loads through `.storybook/preview` and a file of
// `.storybook/` name no Story by themselves (the whole set is CI's, owner, 2027-01-01): both are printed, as is a module
// no Story shows. The result is written to `.screenshots/changed-stories/<commit>.json` with a hash of every changed file,
// so `--verify` refuses it as soon as one of them changes. Exit 0 green, 1 not green, 2 it could not run.
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { DEMO_STORY_SKIP, TARGET_LOCALES } from '../check-locale-leak.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { resolveImportSpecifier } from '../lib/import-resolver.mjs';
import { isCanonicalMantineTitle } from '../lib/mantine-story-scope.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_URL = 'http://localhost:6006';
const LOOPBACK_URL = /^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}$/;
const RELEVANT = /^(?:src|messages|\.storybook)\//;
const TEST_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TEST_FOLDER = /(?:^|\/)__(?:tests|mocks)__\//;
const isTest = (file) => TEST_NAME.test(file) || TEST_FOLDER.test(file);
const CODE = /\.(?:[cm]?[jt]sx?)$/;
const STORY = /\.stories\.(?:ts|tsx)$/;
const TIMEOUT = /Timeout \d+ms exceeded/;
/** Processes of the Story check at once, as the six shards of CI. */
const PARALLEL = 6;

// ---- which Stories ----

function codeFiles(root, dir) {
  if (!existsSync(path.join(root, dir))) return [];
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return codeFiles(root, rel);
    return CODE.test(e.name) && !isTest(rel) ? [rel] : [];
  });
}

/** Static imports, re-exports and `import()` of every code file of `src/` and `.storybook/`, as TypeScript reads them. */
function importGraph(root) {
  const imports = new Map();
  const importers = new Map();
  for (const file of [...codeFiles(root, 'src'), ...codeFiles(root, '.storybook')]) {
    const from = path.join(root, file);
    const targets = ts.preProcessFile(readFileSync(from, 'utf8'), true, true).importedFiles
      .map((f) => resolveImportSpecifier(root, from, f.fileName)).filter(Boolean);
    imports.set(file, targets);
    for (const to of targets) importers.set(to, [...(importers.get(to) ?? []), file]);
  }
  return { imports, importers };
}

/** Everything `.storybook/preview` loads, itself included. */
function previewModules(imports) {
  const seen = new Set([...imports.keys()].filter((f) => /^\.storybook\/preview\.[jt]sx?$/.test(f)));
  for (const file of seen) for (const to of imports.get(file) ?? []) seen.add(to);
  return seen;
}

/** The Story files of the first level above `start` that has any. */
function nearestStories(start, importers) {
  if (STORY.test(start)) return [start];
  const seen = new Set([start]);
  let level = [start];
  while (level.length) {
    const above = level.flatMap((f) => importers.get(f) ?? []);
    const stories = above.filter((f) => STORY.test(f));
    if (stories.length) return stories;
    level = above.filter((f) => !seen.has(f) && seen.add(f));
  }
  return [];
}

/** { storyFiles, global, unshown } for the changed files of `changed` (test files and files outside src, messages, .storybook count for nothing). */
export function affected(root, changed) {
  const relevant = changed.filter((f) => RELEVANT.test(f) && !isTest(f));
  const storyFiles = new Set();
  const global = [];
  const unshown = [];
  if (relevant.length) {
    const { imports, importers } = importGraph(root);
    const everywhere = previewModules(imports);
    for (const file of relevant) {
      if (file.startsWith('.storybook/') || everywhere.has(file)) { global.push(file); continue; }
      const found = nearestStories(file, importers).filter((f) => existsSync(path.join(root, f)));
      if (found.length) for (const story of found) storyFiles.add(story);
      else unshown.push(file);
    }
  }
  return { storyFiles: [...storyFiles].sort(), global: global.sort(), unshown: unshown.sort() };
}

/** The ids the Story check takes for these files: canonical Mantine, no all-locales demo. A file the server does not list is an error. */
function storyIds(index, storyFiles) {
  const entries = Object.values(index?.entries ?? {}).filter((e) => e.type === 'story')
    .map((e) => ({ id: e.id, title: e.title ?? '', file: String(e.importPath ?? '').replace(/^\.\//, '') }));
  const missing = storyFiles.filter((f) => !entries.some((e) => e.file === f));
  if (missing.length) throw new Error(`the Storybook server does not list ${missing.join(', ')}: it does not show the tree under check`);
  return entries.filter((e) => storyFiles.includes(e.file) && isCanonicalMantineTitle(e.title) && !DEMO_STORY_SKIP.test(e.id))
    .map((e) => e.id).sort();
}

// ---- the run and its record ----

const hashes = (root, files) => Object.fromEntries(files.filter((f) => RELEVANT.test(f) && !isTest(f)).sort().map((f) => {
  const full = path.join(root, f);
  return [f, existsSync(full) ? createHash('sha256').update(readFileSync(full)).digest('hex') : null];
}));

/**
 * One process of the Story check over these ids: its errors, and one more for each id when it did not cover every opening.
 * An error in `en` stands for the languages that were not opened after it, every other error for one opening, so the
 * recorded errors explain the missing openings only when they add up (Review 1 of Task 1280, F1).
 */
async function opened(ids, url, check) {
  const r = await check(ids, url);
  const explained = r.errors.reduce((n, e) => n + (e.locale === 'en' ? TARGET_LOCALES.length : 1), 0);
  if (r.expected > 0 && r.scanned + explained === r.expected && (r.errors.length || r.code === 0)) return r.errors;
  return [...r.errors, ...ids.map((storyId) => ({ storyId, reason: `the run did not finish (${r.scanned ?? 0} of ${r.expected ?? 0} openings, exit ${r.code ?? 'none'})` }))];
}

async function runStories(ids, url, check) {
  const groups = Array.from({ length: Math.min(PARALLEL, ids.length) }, (_, k) => ids.filter((_, i) => i % PARALLEL === k));
  let errors = (await Promise.all(groups.map((group) => opened(group, url, check)))).flat();
  // A Story that failed only with a timeout is opened once more, alone; a failed play is never repeated to get green.
  const retried = [...new Set(errors.map((e) => e.storyId))].filter((id) => errors.filter((e) => e.storyId === id).every((e) => TIMEOUT.test(e.reason))).sort();
  if (retried.length) errors = [...errors.filter((e) => !retried.includes(e.storyId)), ...await opened(retried, url, check)];
  return { errors, retried };
}

const errorLine = (e) => `  ${e.storyId}${e.viewport ? ` at ${e.viewport}` : ''}${e.locale ? ` in ${e.locale}` : ''}: ${e.reason}`;

function parse(argv) {
  const args = { base: null, url: DEFAULT_URL, verify: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') args.base = argv[++i] ?? null;
    else if (argv[i] === '--verify') args.verify = true;
    else if (argv[i].startsWith('--url=') && LOOPBACK_URL.test(argv[i].slice(6))) args.url = argv[i].slice(6);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!args.base) throw new Error('--base <commit> is required');
  return args;
}

export async function main(argv, deps) {
  const { root, log } = deps;
  try {
    const { base, url, verify } = parse(argv);
    const sha = deps.sha(base);
    const changed = deps.changed(sha);
    const record = path.join(root, '.screenshots', 'changed-stories', `${sha}.json`);
    const files = hashes(root, changed);
    if (verify) {
      if (!existsSync(record)) { log(`changed-stories: no run recorded for ${sha}; the implementer runs it without --verify`); return 1; }
      const r = JSON.parse(readFileSync(record, 'utf8'));
      const moved = [...new Set([...Object.keys(files), ...Object.keys(r.files)])].filter((f) => files[f] !== r.files[f]);
      if (moved.length) { log(`changed-stories: changed since the run of ${r.finished}: ${moved.join(', ')}`); return 1; }
      log(`changed-stories: run of ${r.finished}, ${r.stories.length} Stories of ${r.storyFiles.length} files, ${r.errors.length} errors, ${r.retried.length} opened again after a timeout`);
      log(`  names no Story by itself: ${r.global.join(', ') || 'none'}; shown by no Story: ${r.unshown.join(', ') || 'none'}`);
      for (const e of r.errors) log(errorLine(e));
      return r.passed ? 0 : 1;
    }
    const found = affected(root, changed);
    const ids = found.storyFiles.length ? storyIds(await deps.index(url), found.storyFiles) : [];
    log(`changed-stories: ${ids.length} Stories of ${found.storyFiles.length} files on ${url}`);
    log(`  names no Story by itself: ${found.global.join(', ') || 'none'}; shown by no Story: ${found.unshown.join(', ') || 'none'}`);
    const { errors, retried } = ids.length ? await runStories(ids, url, deps.check) : { errors: [], retried: [] };
    const passed = errors.length === 0;
    mkdirSync(path.dirname(record), { recursive: true });
    writeFileSync(record, `${JSON.stringify({ base: sha, finished: new Date().toISOString(), url, passed, files, ...found, stories: ids, errors, retried }, null, 2)}\n`);
    for (const e of errors) log(errorLine(e));
    log(`changed-stories: ${passed ? 'green' : `${errors.length} errors`}; ${ids.length} Stories, ${retried.length} opened again after a timeout`);
    return passed ? 0 : 1;
  } catch (e) {
    log(`changed-stories could not run: ${e.message}`);
    return 2;
  }
}

// ---- the real programs ----

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

const zero = (text) => text.split('\0').filter(Boolean);

function checkLocaleLeak(ids, url) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'check-locale-leak.mjs'), `--url=${url}`, '--mantine-only', '--report-only-leaks', `--story=${ids.join(',')}`], { cwd: ROOT, windowsHide: true });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { text += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      const dir = /Output: (.+)/.exec(text)?.[1].trim();
      const file = dir && path.join(dir, 'report.json');
      if (!file || !existsSync(file)) { reject(new Error(`check-locale-leak wrote no report (exit ${code}): ${text.trim().split('\n').slice(-3).join(' ')}`)); return; }
      const report = JSON.parse(readFileSync(file, 'utf8'));
      resolve({ code, expected: report.expected, scanned: report.scanned, errors: report.errors });
    });
  });
}

/** Git, the running server and the Story check; a test or a probe replaces the parts it needs. */
export const real = {
  root: ROOT,
  sha: (ref) => git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim(),
  changed: (sha) => [...new Set([...zero(git(['diff', '--name-only', '-z', sha, '--'])), ...zero(git(['ls-files', '--others', '--exclude-standard', '-z']))])],
  index: async (url) => {
    const response = await fetch(`${url}/index.json`, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (response.status !== 200) throw new Error(`${url}/index.json answered ${response.status}`);
    return response.json();
  },
  check: checkLocaleLeak,
  log: (line) => console.log(line),
};

if (isEntryPoint(import.meta.url)) process.exitCode = await main(process.argv.slice(2), real);
