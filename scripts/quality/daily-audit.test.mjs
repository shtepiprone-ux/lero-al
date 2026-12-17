// node --test scripts/quality/daily-audit.test.mjs
// Task 1219 (owner decision O1219-1, 2026-12-16): the dependency audit of ci.yml runs on a pull request, a push to main and once
// a week, so an advisory (GHSA-p4f5-76q4-ffq7 `vite`, published 17:26 UTC, found by the CI run of 21:09) can stand on main for a
// week unseen. `.github/workflows/dependency-audit.yml` runs the same audit every day.
// OWASP GitHub Actions Security: "Always set permissions: {} at the workflow level to disable all permissions by default.";
// Vulnerable Dependency Management: "It's highly recommended to perform automated analysis of the dependencies from the birth
// of the project."
// - AC2: the parsed workflow has a daily `schedule`, `permissions: {}`, exactly one job, no `secrets.`, and that job's `steps`,
//   `permissions` and `runs-on` deep-equal those of the `dependencies` job of ci.yml; planted copies with the audit step
//   removed, `continue-on-error` added, the weekly `cron` and an empty file each fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (name) => readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8');
const CI_TEXT = read('ci.yml');
const DAILY_TEXT = read('dependency-audit.yml');
const AUDIT_RUNS = ['node scripts/quality/audit-gate.mjs --omit-dev --level high', 'node scripts/quality/audit-gate.mjs --level high'];

/** A cron of five fields that runs once a day: a fixed minute and hour, every day, month and weekday. */
const isDaily = (cron) => /^\d{1,2} \d{1,2} \* \* \*$/.test(String(cron));

/** What is wrong with a workflow text as the daily audit; an empty list when nothing is. */
export function dailyAuditProblems(text, ciText = CI_TEXT) {
  const found = [];
  let workflow;
  try { workflow = yaml.load(text); } catch (error) { return [`the file does not parse: ${error.message}`]; }
  if (!workflow || typeof workflow !== 'object') return ['the file is empty or not a workflow'];
  const ci = yaml.load(ciText)?.jobs?.dependencies;
  if (!ci) return ['ci.yml has no job `dependencies` to equal'];

  const triggers = Object.keys(workflow.on ?? {}).sort();
  if (triggers.join(',') !== 'schedule,workflow_dispatch') found.push(`the triggers are [${triggers}], not schedule and workflow_dispatch`);
  const crons = (workflow.on?.schedule ?? []).map((s) => s?.cron);
  if (crons.length !== 1 || !crons.every(isDaily)) found.push(`the schedule [${crons}] is not one daily cron`);
  if (JSON.stringify(workflow.permissions) !== '{}') found.push('the workflow level `permissions` is not {}');
  const names = Object.keys(workflow.jobs ?? {});
  if (names.length !== 1) { found.push(`the workflow has ${names.length} jobs, not one`); return found; }
  if (/\bsecrets\./.test(text)) found.push('the text names `secrets.`');
  if (/continue-on-error/.test(text)) found.push('the text holds `continue-on-error`: a failing step would not fail the run');

  const job = workflow.jobs[names[0]];
  if (!job || typeof job !== 'object') return [...found, 'the job is not an object'];
  if (job['timeout-minutes'] !== 10) found.push('the job does not time out at 10 minutes');
  for (const key of ['runs-on', 'permissions', 'steps']) {
    try { assert.deepStrictEqual(job[key], ci[key]); } catch { found.push(`the job's \`${key}\` differs from the \`dependencies\` job of ci.yml`); }
  }
  const runs = (job.steps ?? []).map((s) => s?.run ?? '');
  for (const audit of AUDIT_RUNS) if (!runs.includes(audit)) found.push(`no step runs \`${audit}\``);
  return found;
}

test('[AC2] the daily workflow audits as ci.yml does, every day, with no permission and no secret', () => {
  assert.deepEqual(dailyAuditProblems(DAILY_TEXT), []);
  const workflow = yaml.load(DAILY_TEXT);
  assert.equal(workflow.name, 'Daily dependency audit');
  assert.deepEqual(workflow.on.schedule, [{ cron: '37 5 * * *' }]);
  assert.ok('workflow_dispatch' in workflow.on);
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs).length, 1);
  assert.deepEqual(Object.values(workflow.jobs)[0].permissions, { contents: 'read' });
  assert.equal(Object.values(workflow.jobs)[0]['runs-on'], 'ubuntu-24.04');
});

test('[AC2] planted copies fail: the audit step removed, continue-on-error added, the weekly cron, an extra job, a secret, an empty file', () => {
  const second = 'node scripts/quality/audit-gate.mjs --level high';
  const secondStep = DAILY_TEXT.split('\n').findIndex((line) => line.trim() === `run: ${second}`);
  assert.ok(secondStep > 0, 'the second audit step is in the file');
  const lines = DAILY_TEXT.split('\n');
  const planted = {
    'the second audit step removed': [...lines.slice(0, secondStep - 3), ...lines.slice(secondStep + 1)].join('\n'),
    'continue-on-error added': DAILY_TEXT.replace(/^(\s+)run: node scripts\/quality\/audit-gate\.mjs --level high$/m, '$1continue-on-error: true\n$&'),
    'the weekly cron': DAILY_TEXT.replace('"37 5 * * *"', '"17 4 * * 1"'),
    'no workflow_dispatch and a pull_request trigger': DAILY_TEXT.replace(/^ {2}workflow_dispatch:.*$/m, '  pull_request:'),
    'a workflow-level permission': DAILY_TEXT.replace(/^permissions: \{\}$/m, 'permissions:\n  contents: read'),
    'an extra job': `${DAILY_TEXT}  extra:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo extra\n`,
    'a secret': `${DAILY_TEXT}\n# \${{ secrets.GITHUB_TOKEN }}\n`,
    'an empty file': '',
    'a file with only spaces': '  \n',
    'a text that does not parse': 'jobs: [',
  };
  for (const [name, text] of Object.entries(planted)) {
    assert.notDeepEqual(dailyAuditProblems(text), [], name);
  }
  // The extra job is refused for that reason, not because the copy broke something else (Task 1219 Revision 1 R1-2, Review 1 F2).
  assert.deepEqual(dailyAuditProblems(planted['an extra job']), ['the workflow has 2 jobs, not one']);
  assert.notEqual(planted['the second audit step removed'], DAILY_TEXT);
  assert.notEqual(planted['continue-on-error added'], DAILY_TEXT);
  assert.notEqual(planted['the weekly cron'], DAILY_TEXT);
});

test('[AC2] ci.yml itself still holds the job the daily one equals, and its own weekly run', () => {
  const ci = yaml.load(CI_TEXT);
  assert.ok(ci.jobs.dependencies, 'the job `dependencies`');
  assert.deepEqual(ci.on.schedule, [{ cron: '17 4 * * 1' }], 'ci.yml keeps its weekly run (Task 1219 does not change it)');
  assert.deepEqual(dailyAuditProblems(DAILY_TEXT, 'jobs: {}'), ['ci.yml has no job `dependencies` to equal']);
});
