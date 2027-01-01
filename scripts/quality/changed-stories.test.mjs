// node --test scripts/quality/changed-stories.test.mjs
// Task 1280, owner, 2027-01-01 (translated): the implementer runs the changed Stories at the end of the task and the task is
// not done until the run is green; the reviewer reads the result and runs no Story again. Every case runs on a decoy
// project in a temporary folder, with Git, the Storybook index and the Story check injected: no case starts a program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { affected, main } from './changed-stories.mjs';

const FILES = {
  '.storybook/preview.tsx': "import '../src/theme'\n",
  'src/theme.ts': "export const theme = 1\n",
  'src/ui/Button.tsx': "export const Button = 1\n",
  'src/ui/index.ts': "export { Button } from './Button'\n",
  'src/ui/helper.ts': "export const helper = 1\n",
  'src/ui/Card.tsx': "import { helper } from './helper'\nexport const Card = helper\n",
  'src/page/Page.tsx': "import { Card } from '@/ui/Card'\nexport const Page = Card\n",
  'src/server/action.ts': "export const action = 1\n",
  'src/stories/Button.stories.tsx': "import { Button } from '../ui'\nimport '../theme'\n",
  'src/stories/Card.stories.tsx': "import { Card } from '../ui/Card'\n",
  'src/stories/Page.stories.tsx': "import { Page } from '../page/Page'\n",
};

const INDEX = { entries: Object.fromEntries([
  ['b--default', 'Patterns/Mantine/Button', 'Button'], ['b--locale-stress', 'Patterns/Mantine/Button', 'Button'],
  ['c--default', 'Patterns/Mantine/Card', 'Card'], ['c--wide', 'Patterns/Mantine/Card', 'Card'],
  ['p--default', 'Patterns/Mantine/Page', 'Page'], ['l--default', 'Legacy/Card', 'Card'],
].map(([id, title, file]) => [id, { id, type: 'story', title, name: id, importPath: `./src/stories/${file}.stories.tsx` }])) };

function project(changed) {
  const root = mkdtempSync(path.join(tmpdir(), 'changed-stories-'));
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  for (const [file, text] of Object.entries(FILES)) write(file, text);
  // `calls` holds every list of ids the check was given, in order
  const calls = [];
  let answer = () => [];
  const out = [];
  const deps = {
    root,
    sha: (ref) => (ref === 'HEAD' ? 'abc1234' : ref),
    changed: () => changed,
    index: async () => INDEX,
    // what `check-locale-leak.mjs` wrote for these ids and the code it ended with: its report, with the errors the case gives
    // them; an error in `en` costs the three languages that are then not opened, as in the real check
    check: async (ids) => {
      calls.push(ids);
      const errors = answer(ids);
      const missed = errors.reduce((n, e) => n + (e.locale === 'en' ? 3 : 1), 0);
      return { code: errors.length ? 1 : 0, expected: ids.length * 9, scanned: ids.length * 9 - missed, errors };
    },
    log: (line) => out.push(line),
  };
  return {
    root, write, calls, out, deps,
    answers: (fn) => { answer = fn; },
    run: (...args) => main(['--base', 'HEAD', ...args], deps),
    record: () => JSON.parse(readFileSync(path.join(root, '.screenshots/changed-stories/abc1234.json'), 'utf8')),
    done: () => rmSync(root, { recursive: true, force: true }),
  };
}

const timeout = (storyId) => ({ storyId, viewport: 'desktop-1280', locale: 'en', reason: 'page.waitForFunction: Timeout 15000ms exceeded.' });
const play = (storyId) => ({ storyId, viewport: 'desktop-1280', locale: 'en', reason: 'Story render/play failed' });

test('[1280-I8] a changed module is run in the nearest Stories above it, and no Story is chosen by hand', () => {
  const p = project([]);
  try {
    const of = (...changed) => affected(p.root, changed).storyFiles;
    // through a barrel, and no higher than the first level a Story imports
    assert.deepEqual(of('src/ui/Button.tsx'), ['src/stories/Button.stories.tsx']);
    assert.deepEqual(of('src/ui/helper.ts'), ['src/stories/Card.stories.tsx']);
    assert.deepEqual(of('src/ui/Card.tsx'), ['src/stories/Card.stories.tsx']);
    // a changed Story itself
    assert.deepEqual(of('src/stories/Page.stories.tsx'), ['src/stories/Page.stories.tsx']);
    // a module every Story loads through the preview names no Story by itself, and a module no Story shows has none: both are said
    assert.deepEqual(affected(p.root, ['src/theme.ts', 'src/server/action.ts']), { storyFiles: [], global: ['src/theme.ts'], unshown: ['src/server/action.ts'] });
  } finally { p.done(); }
});

test('[1280-I8] the run takes every Mantine Story of those files, writes its record and exits 0 only when all are green', async () => {
  const p = project(['src/ui/Card.tsx', 'src/ui/Button.tsx']);
  try {
    assert.equal(await p.run(), 0);
    assert.deepEqual(p.calls.flat().sort(), ['b--default', 'c--default', 'c--wide']);
    assert.equal(p.record().passed, true);
    p.answers((ids) => ids.filter((id) => id === 'c--wide').map(play));
    assert.equal(await p.run(), 1);
    assert.equal(p.record().passed, false);
    assert.match(p.out.join('\n'), /c--wide[\s\S]*Story render\/play failed/);
  } finally { p.done(); }
});

test('[1280-I8] a Story that failed only with a timeout is opened once more; a failed play is not', async () => {
  const p = project(['src/ui/Card.tsx']);
  try {
    const opens = () => p.calls.filter((ids) => ids.includes('c--wide')).length;
    p.answers((ids) => (opens() === 1 ? ids.filter((id) => id === 'c--wide').map(timeout) : []));
    assert.equal(await p.run(), 0);
    assert.deepEqual(p.calls.at(-1), ['c--wide']);
    assert.deepEqual(p.record().retried, ['c--wide']);
    p.calls.length = 0;
    p.answers((ids) => (opens() === 1 ? ids.filter((id) => id === 'c--wide').map((id) => ({ ...timeout(id), locale: 'sq' })) : []));
    assert.equal(await p.run(), 0, 'an error outside en stands for one opening');
    p.calls.length = 0;
    p.answers(() => [play('c--wide')]);
    assert.equal(await p.run(), 1);
    assert.equal(opens(), 1);
    p.calls.length = 0;
    p.answers((ids) => ids.filter((id) => id === 'c--wide').map(timeout));
    assert.equal(await p.run(), 1, 'a timeout that stays is a failure');
  } finally { p.done(); }
});

test('[1280-I8] --verify reads the record and opens no Story: it fails with no record, with a red one and after any further change', async () => {
  const p = project(['src/ui/Card.tsx']);
  try {
    assert.equal(await p.run('--verify'), 1, 'no record');
    await p.run();
    p.calls.length = 0;
    assert.equal(await p.run('--verify'), 0);
    assert.equal(p.calls.length, 0);
    p.write('src/ui/Card.tsx', "export const Card = 2\n");
    assert.equal(await p.run('--verify'), 1);
    assert.match(p.out.join('\n'), /changed since the run[\s\S]*src\/ui\/Card\.tsx/);
    p.answers(() => [play('c--default')]);
    await p.run();
    assert.equal(await p.run('--verify'), 1, 'a red record');
  } finally { p.done(); }
});

test('[1280-I8] a change no Story shows passes without a Storybook server, and test files count for nothing', async () => {
  const p = project(['src/server/action.ts', 'src/ui/__tests__/Card.test.tsx', 'docs/a.md']);
  try {
    p.deps.index = async () => { throw new Error('no server'); };
    assert.equal(await p.run(), 0);
    assert.deepEqual(p.record().stories, []);
    assert.equal(await p.run('--verify'), 0);
    assert.deepEqual(Object.keys(p.record().files), ['src/server/action.ts']);
  } finally { p.done(); }
});

test('[1280-I8] a check that did not cover every opening, and a server that does not list a changed Story file, are not a pass', async () => {
  const p = project(['src/ui/Card.tsx']);
  try {
    p.deps.check = async (ids) => ({ code: 0, expected: ids.length * 9, scanned: 1, errors: [] });
    assert.equal(await p.run(), 1);
    assert.match(p.out.join('\n'), /did not finish/);
    p.deps.check = async () => ({ code: 0, expected: 0, scanned: 0, errors: [] });
    assert.equal(await p.run(), 1, 'nothing opened');
    // Review 2, F4: every opening covered and no error recorded is green only when the process also ended with 0
    for (const code of [null, 1]) {
      p.deps.check = async (ids) => ({ code, expected: ids.length * 9, scanned: ids.length * 9, errors: [] });
      assert.equal(await p.run(), 1, `everything opened, no error, exit ${code}`);
    }
    // Review 1, F1: a process that ended early after one timeout says nothing of the Stories it never opened, so the
    // timeout is not opened again and the run is red, whether a signal ended it (no code) or it ended with a code
    for (const code of [null, 1]) {
      p.calls.length = 0;
      p.deps.check = async (ids) => {
        p.calls.push(ids);
        if (p.calls.length === 1) return { code, expected: 18, scanned: 6, errors: [timeout(ids[0])] };
        return { code: 0, expected: ids.length * 9, scanned: ids.length * 9, errors: [] };
      };
      assert.equal(await p.run(), 1, `ended with exit ${code}`);
      // a process a signal ended has no code, and the line does not call that 0
      assert.ok(p.out.join('\n').includes(`6 of 18 openings, exit ${code ?? 'none'})`), `the line of exit ${code}`);
      assert.deepEqual(p.calls, [['c--default'], ['c--wide']], 'nothing of the unfinished group is opened again');
    }
    p.deps.index = async () => ({ entries: {} });
    assert.equal(await p.run(), 2);
    assert.match(p.out.join('\n'), /does not list src\/stories\/Card\.stories\.tsx/);
  } finally { p.done(); }
});

test('[1280-I8] a call the script does not know is refused, not read as a pass', async () => {
  const p = project([]);
  try {
    assert.equal(await main([], p.deps), 2);
    assert.equal(await main(['--base', 'HEAD', '--story=c--wide'], p.deps), 2);
    assert.equal(await main(['--base', 'HEAD', '--url=http://example.com:6006'], p.deps), 2);
  } finally { p.done(); }
});
