#!/usr/bin/env node
// node scripts/quality/harden-runner-drops.mjs <run-id>
// Task 1190 Revision 3 R4 (Review 4 F3): Harden-Runner v2.22.2 refused allowed hosts on GitHub-hosted runners
// (`main` run 48639131407, `Locale leak (5/6)`), and a green job does not show it. This reads the run's log
// (`gh run view <run-id> --log`) and exits 1 when a job's agent log holds `ip address dropped: <ip>` for an address no
// example.org lookup returned (the canary of the step "Egress block in force"), naming the job, the address and the host
// it was resolved for; also exits 1 when a job's agent log lacks the canary refusal `domain not allowed: example.org`,
// so a log the agent never wrote to is not a pass (Revision 4, Review 5 F5); 0 when there is neither; 2 on a usage or
// `gh` error and on a log with no job line.
// The agent's lines (step-security/agent v0.18.2): `domain resolved: <host>, ip address: <ip>, TTL: <n>`
// (`dnsproxy.go:254`), `domain not allowed: <host>` answered with the sinkhole address (`dnsproxy.go:52`, `:218-235`),
// `ip address dropped: <ip>` (`netmon.go:122`), each written by `WriteLog` after the time "Mon, 02 Jan 2006 15:04:05 MST"
// in Etc/GMT and a colon (`log.go`). The Harden-Runner post step prints them; a line without that prefix is another
// step's output, not the agent's log. The step is not read by name: `gh run view --log` names the steps of a matrix job
// `UNKNOWN STEP` (run 48639131407, `Locale leak (5/6)`).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SINKHOLE = '54.185.253.63';
const CANARY = 'example.org';
const AGENT_LINE = /^\S+ [A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT:(.*)$/;
const RESOLVED = /^domain resolved: ([^,\s]+), ip address: (\d{1,3}(?:\.\d{1,3}){3}), TTL: \d+$/;
const NOT_ALLOWED = /^domain not allowed: (\S+)$/;
const DROPPED = /^ip address dropped: (\d{1,3}(?:\.\d{1,3}){3})$/;

/** True for a GitHub Actions run id: digits only, so it can only be an argument of `gh run view`. */
export function validRunId(id) {
  return typeof id === 'string' && /^[0-9]{1,20}$/.test(id);
}

const bare = (host) => host.replace(/\.$/, '');

/** Every job of a run log (`job<TAB>step<TAB>text` lines), each with its agent's lookups, drops and canary refusal. */
function parse(log) {
  const jobs = new Map();
  for (const line of log.split(/\r?\n/)) {
    const [job, step, rest] = line.split('\t', 3);
    if (!job || step === undefined) continue;
    if (!jobs.has(job)) jobs.set(job, { hosts: new Map(), dropped: [], canary: false });
    const j = jobs.get(job);
    const agent = AGENT_LINE.exec(rest ?? '');
    if (!agent) continue;
    const message = agent[1];
    const add = (ip, host) => j.hosts.set(ip, [...new Set([...(j.hosts.get(ip) ?? []), host])]);
    let m;
    if ((m = RESOLVED.exec(message))) add(m[2], m[1]);
    else if ((m = NOT_ALLOWED.exec(message))) {
      add(SINKHOLE, m[1]);
      if (bare(m[1]) === CANARY) j.canary = true;
    } else if ((m = DROPPED.exec(message)) && !j.dropped.includes(m[1])) j.dropped.push(m[1]);
  }
  return jobs;
}

/** The drops of a run log (`gh run view --log`) that no example.org lookup explains, in log order. */
export function drops(log) {
  const out = [];
  for (const [job, j] of parse(log)) {
    for (const ip of j.dropped) {
      const hosts = j.hosts.get(ip) ?? [];
      if (!hosts.some((h) => bare(h) === CANARY)) out.push({ job, ip, hosts });
    }
  }
  return out;
}

/**
 * The command's result for a run log: 2 when it holds no job line; 1 when a job's agent log lacks the canary refusal
 * (Revision 4, Review 5 F5: a log the agent never wrote to is not a pass) or a drop is unexplained; else 0.
 */
export function verdict(log) {
  const jobs = parse(log);
  if (jobs.size === 0) return { code: 2, lines: ['harden-runner-drops: the run log holds no job line'] };
  const lines = [];
  for (const [job, j] of jobs) if (!j.canary) lines.push(`${job}: no agent log with the canary refusal`);
  const found = drops(log);
  for (const d of found) {
    const host = d.hosts.length ? d.hosts.map(bare).join(', ') : 'no lookup of it in the job\'s agent log';
    lines.push(`${d.job}: ip address dropped: ${d.ip} (resolved for: ${host})`);
  }
  return { code: lines.length ? 1 : 0, lines };
}

function main(argv) {
  const [id] = argv;
  if (argv.length !== 1 || !validRunId(id)) {
    console.error('usage: node scripts/quality/harden-runner-drops.mjs <run-id>');
    return 2;
  }
  let log;
  try {
    log = execFileSync('gh', ['run', 'view', id, '--log'], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  } catch (error) {
    console.error(`gh run view ${id} --log failed: ${error.message}`);
    return 2;
  }
  const { code, lines } = verdict(log);
  if (code === 2) {
    console.error(lines.join('\n'));
    return 2;
  }
  for (const l of lines) console.log(l);
  console.log(code ? `harden-runner-drops: run ${id}: ${lines.length} finding(s)` : `harden-runner-drops: run ${id}: every job's agent log holds the canary refusal and no other refused connection`);
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
