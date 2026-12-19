#!/usr/bin/env node
// node scripts/quality/harden-runner-drops.mjs <run-id>
// node scripts/quality/harden-runner-drops.mjs --agent-log <path> [--run-check-follows]
// node scripts/quality/harden-runner-drops.mjs --run-jobs <run-id> --agent-log <path> [--lookups-from-workflow <file>]
// Task 1190 Revision 3 R4 (Review 4 F3): Harden-Runner v2.22.2 refused allowed hosts on GitHub-hosted runners
// (`main` run 48639131407, `Locale leak (5/6)`), and a green job does not show it. This reads the run's log
// (`gh run view <run-id> --log`) and exits 1 when a job's agent log holds `ip address dropped: <ip>` for an address no
// example.org lookup returned (the canary of the step "Egress block in force"), naming the job, the address and the host
// it was resolved for; also exits 1 when a job's agent log lacks the canary refusal `domain not allowed: example.org`,
// so a log the agent never wrote to is not a pass (Revision 4, Review 5 F5), and (Revision 5 R5 (a), Review 7 F6) when
// it holds `domain not allowed: <host>` for any host but example.org, and (Revision 6 R1, Review 8 F8) when it holds
// `Reverted changes` (agent v0.18.2 `agent.go:479`: the agent took its block away, so nothing after is dropped or
// refused); 0 when there is none; 2 on a usage or `gh` error and on a log with no job line. A drop of exactly
// 169.254.169.123 is a note, not a finding (Revision 7 R2, Review 10 F10): the Amazon Time Sync Service, "available over
// the following IP addresses: IPv4: 169.254.169.123", link-local, "restricts this traffic to within your VPC"
// (https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configure-ec2-ntp.html); the runner's time client can query it
// before any step of the job runs. Every other address, 169.254.169.254 (instance metadata) included, stays a finding.
// Revision 8 R1 (Review 12 F12): a drop the agent log holds before the job's first canary refusal, of an address no
// lookup of that job's agent log returned, is a note: Harden-Runner's `pre:` script runs before every step, so until the
// step "Egress block in force" stops the time services (run 49079953097: chrony asked a pool.ntp.org server it had
// resolved before the agent) no step of the job has run. A drop after the canary refusal, or of a looked-up address,
// stays a finding. R3 (Review 12 F13), run mode: a drop with no lookup in its own job, whose address the other jobs of
// the run resolved only for stepsecurity.io or a name under it, is a note (Harden-Runner's own API, allowed by the
// agent); any other host stays a finding. One job's agent log has no other job, so `--agent-log` does not change.
// `--agent-log <path>` (Revision 5 R5 (b), Review 7 F7: the last step "No refused connection" of every job) gives the
// same verdict for one job's raw agent log (`/home/agent/agent.log`, lines "<day>, <date> GMT:<text>" with no job
// prefix); 2 on a missing, unreadable or empty file and on one without an agent line.
// Task 1231 (run 50462460575 of pull request #37; the agent keeps one address per lookup, `dnsproxy.go:155-163`, and
// Harden-Runner's own call to StepSecurity's API before the agent starts used the other one): (1) `--agent-log <path>
// --run-check-follows` leaves exactly one kind of item to `CI Required`, a drop after the canary refusal of an address no
// lookup of the job's agent log returned, as a note; every other finding of the step stays. (2) `--run-jobs <run-id>
// --agent-log <path>` lists the latest execution of every job of the run (`gh api …/actions/runs/<id>/jobs?filter=latest`),
// reads each completed, not skipped job's log (`…/actions/jobs/<id>/logs`), adds the own agent log as the job `CI Required`
// and gives the verdict of the whole run (`verdict`); 2 on a `gh` error, an unread log, no job read, a job entry without
// `id`, `name` or `status`, a name used twice, and an own log with no agent line. (3) `--lookups-from-workflow <file>`
// (the daily audit, one job, no other job to explain a drop): the `domain resolved` lines of the latest completed run of
// that workflow on `main` join the lookups R3 reads; that run's own findings are not reported; 2 when there is no such run
// or a log of it is unread.
// The agent's lines (step-security/agent v0.18.2): `domain resolved: <host>, ip address: <ip>, TTL: <n>`
// (`dnsproxy.go:254`), `domain not allowed: <host>` answered with the sinkhole address (`dnsproxy.go:52`, `:218-235`),
// `ip address dropped: <ip>` (`netmon.go:122`), each written by `WriteLog` after the time "Mon, 02 Jan 2006 15:04:05 MST"
// in Etc/GMT and a colon (`log.go`). The Harden-Runner post step prints them; a line without that prefix is another
// step's output, not the agent's log. The step is not read by name: `gh run view --log` names the steps of a matrix job
// `UNKNOWN STEP` (run 48639131407, `Locale leak (5/6)`).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SINKHOLE = '54.185.253.63';
const CANARY = 'example.org';
const TIME = '[A-Z][a-z]{2}, \\d{2} [A-Z][a-z]{2} \\d{4} \\d{2}:\\d{2}:\\d{2} GMT:(.*)$';
const AGENT_LINE = new RegExp(`^\\S+ ${TIME}`);
const RAW_AGENT_LINE = new RegExp(`^${TIME}`);
const RESOLVED = /^domain resolved: ([^,\s]+), ip address: (\d{1,3}(?:\.\d{1,3}){3}), TTL: \d+$/;
const NOT_ALLOWED = /^domain not allowed: (\S+)$/;
const DROPPED = /^ip address dropped: (\d{1,3}(?:\.\d{1,3}){3})$/;
const REVERTED = 'Reverted changes';
export const TIME_SERVICE = '169.254.169.123';

/** True for a GitHub Actions run id: digits only, so it can only be an argument of `gh run view`. */
export function validRunId(id) {
  return typeof id === 'string' && /^[0-9]{1,20}$/.test(id);
}

const bare = (host) => host.replace(/\.$/, '');

// `early`: the addresses dropped only before the canary refusal (Revision 8 R1).
const newJob = () => ({ hosts: new Map(), dropped: [], early: new Set(), refused: [], canary: false, reverted: false, agentLines: 0 });

/** One agent message into its job's lookups, drops (and whether the canary was already seen), refusals and revert. */
function read(j, message) {
  j.agentLines += 1;
  const add = (ip, host) => j.hosts.set(ip, [...new Set([...(j.hosts.get(ip) ?? []), host])]);
  let m;
  if (message === REVERTED) j.reverted = true;
  else if ((m = RESOLVED.exec(message))) add(m[2], m[1]);
  else if ((m = NOT_ALLOWED.exec(message))) {
    add(SINKHOLE, m[1]);
    if (bare(m[1]) === CANARY) j.canary = true;
    else if (!j.refused.includes(bare(m[1]))) j.refused.push(bare(m[1]));
  } else if ((m = DROPPED.exec(message))) {
    if (j.canary) j.early.delete(m[1]);
    else if (!j.dropped.includes(m[1])) j.early.add(m[1]);
    if (!j.dropped.includes(m[1])) j.dropped.push(m[1]);
  }
}

const OWN_API = (host) => host === 'stepsecurity.io' || host.endsWith('.stepsecurity.io');

/**
 * The first other job's lookup of `ip` when every lookup of it by the other jobs is a stepsecurity.io name (R3). `lookups`
 * (Task 1231) are the jobs of another run, `[label, job]`, that only explain: they are never judged.
 */
function ownApi(jobs, job, ip, lookups) {
  if (ip === SINKHOLE) return undefined;
  const seen = [];
  for (const [other, j] of [...jobs, ...lookups]) if (other !== job) for (const h of j.hosts.get(ip) ?? []) seen.push({ job: other, host: bare(h).toLowerCase() });
  return seen.length && seen.every((s) => OWN_API(s.host)) ? seen[0] : undefined;
}

/** Every job of a run log (`job<TAB>step<TAB>text` lines), each with its agent's lookups, drops and canary refusal. */
function parse(log) {
  const jobs = new Map();
  for (const line of log.split(/\r?\n/)) {
    const [job, step, rest] = line.split('\t', 3);
    if (!job || step === undefined) continue;
    if (!jobs.has(job)) jobs.set(job, newJob());
    const agent = AGENT_LINE.exec(rest ?? '');
    if (agent) read(jobs.get(job), agent[1]);
  }
  return jobs;
}

/** The drops of the parsed jobs that no example.org lookup explains, in log order. */
function unexplained(jobs) {
  const out = [];
  for (const [job, j] of jobs) {
    for (const ip of j.dropped) {
      const hosts = j.hosts.get(ip) ?? [];
      if (!hosts.some((h) => bare(h) === CANARY)) out.push({ job, ip, hosts });
    }
  }
  return out;
}

/** The drops of a run log (`gh run view --log`) that no example.org lookup explains, in log order. */
export function drops(log) {
  return unexplained(parse(log));
}

/**
 * The findings of the parsed jobs: a revert, no canary refusal, a DNS refusal of another host, an unexplained drop; and
 * the notes: a drop of exactly the time service (Revision 7 R2), a no-lookup drop before the canary refusal (Revision 8
 * R1), a no-lookup drop of Harden-Runner's own API as the other jobs resolved it (Revision 8 R3). With `follows` (Task 1231,
 * `--run-check-follows`) one more note: a no-lookup drop after the canary refusal, which `CI Required` judges across the run.
 */
function findings(jobs, { follows = false, lookups = [] } = {}) {
  const lines = [];
  const notes = [];
  for (const [job, j] of jobs) if (j.reverted) lines.push(`${job}: the agent reverted its changes: egress was not blocked`);
  for (const [job, j] of jobs) if (!j.canary) lines.push(`${job}: no agent log with the canary refusal`);
  for (const [job, j] of jobs) for (const host of j.refused) lines.push(`${job}: domain not allowed: ${host}`);
  for (const d of unexplained(jobs)) {
    if (d.ip === TIME_SERVICE) {
      notes.push(`${d.job}: the time service ${TIME_SERVICE} was dropped (link-local, Amazon Time Sync Service)`);
      continue;
    }
    const j = jobs.get(d.job);
    if (!d.hosts.length && j.canary && j.early.has(d.ip)) {
      notes.push(`${d.job}: ${d.ip} was dropped before the job's first step ended (no lookup of it in the agent log)`);
      continue;
    }
    if (follows && !d.hosts.length && j.canary) {
      notes.push(`${d.job}: ${d.ip} was dropped after the canary refusal (no lookup of it in the job's agent log); left to CI Required, which judges it across the run`);
      continue;
    }
    const own = d.hosts.length ? undefined : ownApi(jobs, d.job, d.ip, lookups);
    if (own) {
      notes.push(`${d.job}: ${d.ip} was dropped (resolved for ${own.host} in ${own.job}: Harden-Runner's own API)`);
      continue;
    }
    const host = d.hosts.length ? d.hosts.map(bare).join(', ') : 'no lookup of it in the job\'s agent log';
    lines.push(`${d.job}: ip address dropped: ${d.ip} (resolved for: ${host})`);
  }
  return { lines, notes };
}

/**
 * The command's result for a run log: 2 when it holds no job line; 1 when a job's agent log lacks the canary refusal
 * (Revision 4, Review 5 F5: a log the agent never wrote to is not a pass), refused a lookup other than the canary
 * (Revision 5 R5 (a)), a drop is unexplained or the agent reverted its changes (Revision 6 R1); else 0. A time-service
 * drop is in `notes` and leaves the code as it is (Revision 7 R2).
 */
export function verdict(log, options) {
  const jobs = parse(log);
  if (jobs.size === 0) return { code: 2, lines: ['harden-runner-drops: the run log holds no job line'], notes: [] };
  const { lines, notes } = findings(jobs, options);
  return { code: lines.length ? 1 : 0, lines, notes };
}

/**
 * The same result for one job's raw agent log (Revision 5 R5 (b)): 2 when it holds no agent line. With
 * `{ runCheckFollows: true }` (Task 1231) a no-lookup drop after the canary refusal is a note, left to `CI Required`.
 */
export function agentLogVerdict(text, label, options) {
  const j = newJob();
  for (const line of text.split(/\r?\n/)) {
    const agent = RAW_AGENT_LINE.exec(line);
    if (agent) read(j, agent[1]);
  }
  if (j.agentLines === 0) return { code: 2, lines: [`harden-runner-drops: ${label} holds no agent line`], notes: [] };
  const { lines, notes } = findings(new Map([[label, j]]), { follows: options?.runCheckFollows === true });
  return { code: lines.length ? 1 : 0, lines, notes };
}

const OWN_JOB = 'CI Required';
const DAILY_OWN_JOB = 'Run check';
const WORKFLOW_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,98}\.ya?ml$/;

/** True for a plain workflow file name (`ci.yml`): it becomes one path segment of a `gh api` endpoint. */
export function validWorkflowFile(file) {
  return typeof file === 'string' && WORKFLOW_FILE.test(file);
}

/** Why an own agent log cannot be judged ('' when it can): not text, or no line in the agent's format. */
function ownProblem(text) {
  if (typeof text !== 'string') return 'the own agent log is not text';
  return text.split(/\r?\n/).some((line) => RAW_AGENT_LINE.test(line)) ? '' : 'the own agent log holds no agent line';
}

/** The jobs of a `jobs` answer that are read: completed and not skipped. Throws on an entry without `id`, `name` or `status`. */
function jobsToRead(jobs, what) {
  if (!Array.isArray(jobs)) throw new Error(`${what}: the jobs are not a list`);
  const out = [];
  for (const job of jobs) {
    const named = typeof job?.name === 'string' && job.name !== '' && !/[\t\r\n]/.test(job.name);
    if (!named || !Number.isInteger(job.id) || typeof job.status !== 'string') throw new Error(`${what}: a job entry lacks a numeric id, a name or a status`);
    if (job.status === 'completed' && job.conclusion !== 'skipped') out.push(job);
  }
  return out;
}

/** Every line of each job's log as `<job name><TAB>-<TAB><line>`; throws on a log that cannot be read or is empty. */
function readLogs(jobs, readLog, what) {
  const lines = [];
  const names = [];
  for (const job of jobs) {
    if (names.includes(job.name)) throw new Error(`${what}: two jobs are named "${job.name}"`);
    let text;
    try {
      text = readLog(job);
    } catch (error) {
      throw new Error(`${what}: the log of job "${job.name}" cannot be read: ${error.message}`);
    }
    if (typeof text !== 'string' || text.trim() === '') throw new Error(`${what}: the log of job "${job.name}" is empty`);
    names.push(job.name);
    for (const entry of text.split(/\r?\n/)) if (entry) lines.push(`${job.name}\t-\t${entry}`);
  }
  return { lines, names };
}

const failed = (message) => ({ code: 2, lines: [`harden-runner-drops: ${message}`], notes: [], read: [] });

/**
 * The verdict of the whole run (Task 1231, `--run-jobs`): `jobs` is the run's latest-execution jobs list, `readLog(job)` the
 * text of one job's log, `ownText` the raw agent log of the job that runs this check (named `ownJob`, never read from the
 * list: it is still running). `lookups` (`{ label, jobs }`, `--lookups-from-workflow`) are the jobs of another run whose
 * lookups explain a drop and which are not judged. `read` names the listed jobs whose log was read; 2 on anything unread.
 */
export function runJobsVerdict({ jobs, readLog, ownText, ownJob = OWN_JOB, lookups }) {
  try {
    const problem = ownProblem(ownText);
    if (problem) return failed(problem);
    const listed = jobsToRead(jobs, 'the run').filter((job) => job.name !== ownJob);
    if (listed.length === 0) return failed('the run has no completed job whose agent log can be read');
    const run = readLogs(listed, readLog, 'the run');
    for (const rawLine of ownText.split(/\r?\n/)) if (rawLine) run.lines.push(`${ownJob}\t-\t- ${rawLine}`);
    let explaining = [];
    if (lookups) {
      const earlier = jobsToRead(lookups.jobs, lookups.label);
      if (earlier.length === 0) return failed(`${lookups.label} has no completed job whose agent log can be read`);
      const earlierLogs = readLogs(earlier, readLog, lookups.label);
      explaining = [...parse(earlierLogs.lines.join('\n'))].map(([name, j]) => [`${lookups.label}: ${name}`, j]);
    }
    const { lines, notes } = findings(parse(run.lines.join('\n')), { lookups: explaining });
    return { code: lines.length ? 1 : 0, lines, notes, read: run.names, via: lookups?.label };
  } catch (error) {
    return failed(error.message);
  }
}

/** `gh api <args>` as an argument array, never through a shell. */
export function ghApi(args) {
  return execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
}

/** The jobs of the latest execution of a run, all pages (`--paginate --slurp`: one array of pages). */
function listJobs(runId, gh) {
  const pages = JSON.parse(gh([`repos/{owner}/{repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`, '--paginate', '--slurp']));
  if (!Array.isArray(pages) || !pages.every((page) => Array.isArray(page?.jobs))) throw new Error(`the jobs of run ${runId} are not pages with a jobs list`);
  return pages.flatMap((page) => page.jobs);
}

/** The id of the latest completed run of a workflow file on `main`. */
function latestCompletedRun(file, gh) {
  const run = JSON.parse(gh([`repos/{owner}/{repo}/actions/workflows/${file}/runs?branch=main&status=completed&per_page=1`]))?.workflow_runs?.[0];
  if (!Number.isInteger(run?.id)) throw new Error(`${file} has no completed run on main`);
  return run.id;
}

/**
 * `--run-jobs <runId> --agent-log` with `gh` as a function of its arguments (testable with none). `lookupsFrom` is the file
 * of the workflow whose latest completed run on `main` gives the lookups; then the own job is the daily `Run check`.
 * Everything is checked before the first `gh` call: the run id, the own log and the file name.
 */
export function runJobsCheck({ runId, ownText, gh, lookupsFrom }) {
  try {
    if (!validRunId(runId)) return failed('the run id is not digits only');
    const problem = ownProblem(ownText);
    if (problem) return failed(problem);
    if (lookupsFrom !== undefined && !validWorkflowFile(lookupsFrom)) return failed(`${JSON.stringify(lookupsFrom)} is not a workflow file name`);
    const jobs = listJobs(runId, gh);
    let lookups;
    if (lookupsFrom !== undefined) {
      const earlier = latestCompletedRun(lookupsFrom, gh);
      lookups = { label: `${lookupsFrom} run ${earlier}`, jobs: listJobs(String(earlier), gh) };
    }
    const readLog = (job) => gh(['--allow-escape-sequences', `repos/{owner}/{repo}/actions/jobs/${job.id}/logs`]);
    return runJobsVerdict({ jobs, readLog, ownText, ownJob: lookupsFrom === undefined ? OWN_JOB : DAILY_OWN_JOB, lookups });
  } catch (error) {
    return failed(error.message);
  }
}

function report(code, lines, notes, subject, pass) {
  if (code === 2) {
    console.error(lines.join('\n'));
    return 2;
  }
  for (const n of notes) console.log(n);
  for (const l of lines) console.log(l);
  console.log(code ? `harden-runner-drops: ${subject}: ${lines.length} finding(s)` : `harden-runner-drops: ${subject}: ${pass}`);
  return code;
}

const USAGE = 'usage: node scripts/quality/harden-runner-drops.mjs <run-id> | --agent-log <path> [--run-check-follows] | --run-jobs <run-id> --agent-log <path> [--lookups-from-workflow <file>]';

/** The three forms and nothing else, each with its options in this order; undefined for any other arguments. */
function parseArgs(argv) {
  const [a, b, c, d, e, f] = argv;
  if (a === '--agent-log' && b) {
    if (argv.length === 2) return { form: 'agent', file: b, follows: false };
    if (argv.length === 3 && c === '--run-check-follows') return { form: 'agent', file: b, follows: true };
  }
  if (a === '--run-jobs' && validRunId(b) && c === '--agent-log' && d) {
    if (argv.length === 4) return { form: 'jobs', runId: b, file: d };
    if (argv.length === 6 && e === '--lookups-from-workflow' && validWorkflowFile(f)) return { form: 'jobs', runId: b, file: d, lookupsFrom: f };
  }
  if (argv.length === 1 && validRunId(a)) return { form: 'run', id: a };
  return undefined;
}

function main(argv) {
  const form = parseArgs(argv);
  if (!form) {
    console.error(USAGE);
    return 2;
  }
  if (form.form !== 'run') {
    const { file } = form;
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      console.error(`harden-runner-drops: ${file} cannot be read: ${error.message}`);
      return 2;
    }
    if (form.form === 'agent') {
      const { code, lines, notes } = agentLogVerdict(text, file, { runCheckFollows: form.follows });
      return report(code, lines, notes, file, 'the agent log holds the canary refusal and no other refused connection');
    }
    const result = runJobsCheck({ runId: form.runId, ownText: text, gh: ghApi, lookupsFrom: form.lookupsFrom });
    if (result.code !== 2) console.log(`harden-runner-drops: read the agent logs of ${result.read.length} job(s): ${result.read.join('; ')}${result.via ? `; the lookups of ${result.via}` : ''}`);
    return report(result.code, result.lines, result.notes, `run ${form.runId}`, 'every job\'s agent log holds the canary refusal and no other refused connection');
  }
  const { id } = form;
  let log;
  try {
    log = execFileSync('gh', ['run', 'view', id, '--log'], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  } catch (error) {
    console.error(`gh run view ${id} --log failed: ${error.message}`);
    return 2;
  }
  const { code, lines, notes } = verdict(log);
  return report(code, lines, notes, `run ${id}`, 'every job\'s agent log holds the canary refusal and no other refused connection');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
