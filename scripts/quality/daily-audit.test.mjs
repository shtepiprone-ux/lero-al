// node --test scripts/quality/daily-audit.test.mjs
// Task 1219 (owner decision O1219-1, 2026-12-16): the dependency audit of ci.yml runs on a pull request, a push to main and once
// a week, so an advisory (GHSA-p4f5-76q4-ffq7 `vite`, published 17:26 UTC, found by the CI run of 21:09) can stand on main for a
// week unseen. `.github/workflows/dependency-audit.yml` runs the same audit every day.
// OWASP GitHub Actions Security: "Always set permissions: {} at the workflow level to disable all permissions by default.";
// Vulnerable Dependency Management: "It's highly recommended to perform automated analysis of the dependencies from the birth
// of the project."
// - AC2: the parsed workflow has a daily `schedule`, `permissions: {}`, exactly the jobs `dependencies` and `required`, no
//   `secrets.`, and the `dependencies` job's `steps`, `permissions` and `runs-on` deep-equal those of the `dependencies` job
//   of ci.yml; planted copies with the audit step removed, `continue-on-error` added, the weekly `cron`, a third job and an
//   empty file each fail.
// - Task 1231 AC5 (run 50462460575): the second job `required` (`Run check`) is the job `required` of ci.yml without its gate
//   step: the same Harden-Runner step, "Egress block in force", checkout and setup-node, exactly `actions: read` and
//   `contents: read`, `needs: [dependencies]`, and a last step `No refused connection` running the run form with
//   `--lookups-from-workflow ci.yml`, so the lookups of the latest completed ci.yml run on `main` explain a drop.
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
const REQUIRED_RUN = 'node scripts/quality/harden-runner-drops.mjs --run-jobs "$RUN_ID" --agent-log /home/agent/agent.log --lookups-from-workflow ci.yml';
const REQUIRED_ENV = { RUN_ID: '${{ github.run_id }}', GH_TOKEN: '${{ github.token }}' };
const REQUIRED_PERMISSIONS = { actions: 'read', contents: 'read' };
const same = (actual, expected) => { try { assert.deepStrictEqual(actual, expected); return true; } catch { return false; } };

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
  const ciRequired = yaml.load(ciText)?.jobs?.required;
  if (!ciRequired) return ['ci.yml has no job `required` to equal'];

  const triggers = Object.keys(workflow.on ?? {}).sort();
  if (triggers.join(',') !== 'schedule,workflow_dispatch') found.push(`the triggers are [${triggers}], not schedule and workflow_dispatch`);
  const crons = (workflow.on?.schedule ?? []).map((s) => s?.cron);
  if (crons.length !== 1 || !crons.every(isDaily)) found.push(`the schedule [${crons}] is not one daily cron`);
  if (JSON.stringify(workflow.permissions) !== '{}') found.push('the workflow level `permissions` is not {}');
  const names = Object.keys(workflow.jobs ?? {}).sort();
  if (names.join(',') !== 'dependencies,required') { found.push(`the workflow has the jobs [${names}], not dependencies and required`); return found; }
  if (/\bsecrets\./.test(text)) found.push('the text names `secrets.`');
  if (/continue-on-error/.test(text)) found.push('the text holds `continue-on-error`: a failing step would not fail the run');

  const job = workflow.jobs.dependencies;
  if (!job || typeof job !== 'object') return [...found, 'the job `dependencies` is not an object'];
  if (job['timeout-minutes'] !== 10) found.push('the job does not time out at 10 minutes');
  for (const key of ['runs-on', 'permissions', 'steps']) {
    if (!same(job[key], ci[key])) found.push(`the job's \`${key}\` differs from the \`dependencies\` job of ci.yml`);
  }
  const runs = (job.steps ?? []).map((s) => s?.run ?? '');
  for (const audit of AUDIT_RUNS) if (!runs.includes(audit)) found.push(`no step runs \`${audit}\``);

  // Task 1231: the run check, which reads the jobs of this run and the lookups of the latest completed ci.yml run on `main`.
  const required = workflow.jobs.required;
  if (!required || typeof required !== 'object') return [...found, 'the job `required` is not an object'];
  if (required.name !== 'Run check') found.push('the job `required` is not named Run check');
  if (required.if !== 'always()') found.push('the job `required` lacks `if: always()`, so a failed audit skips it');
  if (required['timeout-minutes'] !== 5) found.push('the job `required` does not time out at 5 minutes');
  if (!same([].concat(required.needs ?? []), ['dependencies'])) found.push('the job `required` does not need exactly `dependencies`');
  if (!same(required.permissions, REQUIRED_PERMISSIONS)) found.push('the job `required` does not hold exactly `actions: read` and `contents: read`');
  if (!same(required['runs-on'], ciRequired['runs-on'])) found.push('the job `required` runs on another image than the `required` job of ci.yml');
  const steps = required.steps ?? [];
  if (steps.length !== 5) found.push(`the job \`required\` has ${steps.length} steps, not the four of ci.yml's \`required\` before its gate and the last`);
  if (!same(steps.slice(0, 4), (ciRequired.steps ?? []).slice(0, 4))) found.push('the first four steps of `required` differ from those of the `required` job of ci.yml');
  const last = steps.at(-1);
  if (last?.name !== 'No refused connection') found.push('the last step of `required` is not "No refused connection"');
  else {
    if (last.if !== 'always()') found.push('the last step of `required` lacks `if: always()`');
    if (String(last.run ?? '').trim() !== REQUIRED_RUN) found.push(`the last step of \`required\` does not run \`${REQUIRED_RUN}\``);
    if (!same(last.env, REQUIRED_ENV)) found.push('the last step of `required` does not take exactly RUN_ID and GH_TOKEN');
  }
  return found;
}

test('[AC2] the daily workflow audits as ci.yml does, every day, with no permission and no secret', () => {
  assert.deepEqual(dailyAuditProblems(DAILY_TEXT), []);
  const workflow = yaml.load(DAILY_TEXT);
  assert.equal(workflow.name, 'Daily dependency audit');
  assert.deepEqual(workflow.on.schedule, [{ cron: '37 5 * * *' }]);
  assert.ok('workflow_dispatch' in workflow.on);
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs), ['dependencies', 'required']);
  assert.deepEqual(workflow.jobs.dependencies.permissions, { contents: 'read' });
  assert.equal(workflow.jobs.dependencies['runs-on'], 'ubuntu-24.04');
  // Task 1231 AC5: the run check of the daily workflow
  const required = workflow.jobs.required;
  assert.equal(required.name, 'Run check');
  assert.deepEqual(required.needs, ['dependencies']);
  assert.deepEqual(required.permissions, REQUIRED_PERMISSIONS);
  assert.equal(required.steps.at(-1).run.trim(), REQUIRED_RUN);
  assert.deepEqual(required.steps.at(-1).env, REQUIRED_ENV);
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
    'a third job': `${DAILY_TEXT}  extra:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo extra\n`,
    // Task 1231 AC5: the run check of the daily workflow
    'the lookups option removed': DAILY_TEXT.replace(' --lookups-from-workflow ci.yml', ''),
    'the lookups of another workflow': DAILY_TEXT.replace('--lookups-from-workflow ci.yml', '--lookups-from-workflow dependency-audit.yml'),
    'the run check without needs': DAILY_TEXT.replace(/^ {4}needs: \[dependencies\]\n/m, ''),
    'the run check without if: always()': DAILY_TEXT.replace(/^ {4}if: always\(\)\n/m, ''),
    'the run check with a write scope': DAILY_TEXT.replace('actions: read', 'actions: write'),
    'the run check with a third scope': DAILY_TEXT.replace('actions: read', 'actions: read\n      pull-requests: read'),
    'the run check without the token': DAILY_TEXT.replace(/^ {10}GH_TOKEN: .*\n/m, ''),
    'the run check with the per-job form': DAILY_TEXT.replace('--run-jobs "$RUN_ID" --agent-log /home/agent/agent.log --lookups-from-workflow ci.yml', '--agent-log /home/agent/agent.log --run-check-follows'),
    'the run check renamed': DAILY_TEXT.replace('name: Run check', 'name: Check'),
    'no run check job': DAILY_TEXT.slice(0, DAILY_TEXT.indexOf('\n  required:\n') + 1),
    'a secret': `${DAILY_TEXT}\n# \${{ secrets.GITHUB_TOKEN }}\n`,
    'an empty file': '',
    'a file with only spaces': '  \n',
    'a text that does not parse': 'jobs: [',
  };
  for (const [name, text] of Object.entries(planted)) {
    assert.notDeepEqual(dailyAuditProblems(text), [], name);
  }
  // The third job is refused for that reason, not because the copy broke something else (Task 1219 Revision 1 R1-2, Review 1 F2).
  assert.deepEqual(dailyAuditProblems(planted['a third job']), ['the workflow has the jobs [dependencies,extra,required], not dependencies and required']);
  assert.deepEqual(dailyAuditProblems(planted['no run check job']), ['the workflow has the jobs [dependencies], not dependencies and required']);
  assert.notEqual(planted['the second audit step removed'], DAILY_TEXT);
  assert.notEqual(planted['continue-on-error added'], DAILY_TEXT);
  assert.notEqual(planted['the weekly cron'], DAILY_TEXT);
  // each planted run-check copy differs from the file and is refused for a reason of the run check alone
  for (const [name, text] of Object.entries(planted)) {
    if (!name.startsWith('the run check') && !name.startsWith('the lookups')) continue;
    assert.notEqual(text, DAILY_TEXT, name);
    const problems = dailyAuditProblems(text);
    assert.equal(problems.length, 1, `${name}: ${problems.join(' | ')}`);
    assert.ok(/required|Run check/.test(problems[0]), `${name}: ${problems[0]}`);
  }
});

test('[AC2] ci.yml itself still holds the job the daily one equals, and its own weekly run', () => {
  const ci = yaml.load(CI_TEXT);
  assert.ok(ci.jobs.dependencies, 'the job `dependencies`');
  assert.deepEqual(ci.on.schedule, [{ cron: '17 4 * * 1' }], 'ci.yml keeps its weekly run (Task 1219 does not change it)');
  assert.deepEqual(dailyAuditProblems(DAILY_TEXT, 'jobs: {}'), ['ci.yml has no job `dependencies` to equal']);
});
