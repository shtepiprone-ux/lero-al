#!/usr/bin/env node
// node scripts/quality/harden-runner-drops.mjs <run-id>
// Task 1190 Revision 3 R4 (Review 4 F3): Harden-Runner v2.22.2 refused allowed hosts on GitHub-hosted runners
// (`main` run 48639131407, `Locale leak (5/6)`), and a green job does not show it. This reads the run's log
// (`gh run view <run-id> --log`) and exits 1 when a job's agent log holds `ip address dropped: <ip>` for an address no
// example.org lookup returned (the canary of the step "Egress block in force"), naming the job, the address and the host
// it was resolved for; 0 when there is none; 2 on a usage or `gh` error.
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

/** The drops of a run log (`gh run view --log`) that no example.org lookup explains, in log order. */
export function drops(log) {
  const jobs = new Map();
  for (const line of log.split(/\r?\n/)) {
    const [job, , rest] = line.split('\t', 3);
    const agent = AGENT_LINE.exec(rest ?? '');
    if (!agent) continue;
    const message = agent[1];
    if (!jobs.has(job)) jobs.set(job, { hosts: new Map(), dropped: [] });
    const j = jobs.get(job);
    const add = (ip, host) => j.hosts.set(ip, [...new Set([...(j.hosts.get(ip) ?? []), host])]);
    let m;
    if ((m = RESOLVED.exec(message))) add(m[2], m[1]);
    else if ((m = NOT_ALLOWED.exec(message))) add(SINKHOLE, m[1]);
    else if ((m = DROPPED.exec(message)) && !j.dropped.includes(m[1])) j.dropped.push(m[1]);
  }
  const out = [];
  for (const [job, j] of jobs) {
    for (const ip of j.dropped) {
      const hosts = j.hosts.get(ip) ?? [];
      if (!hosts.some((h) => bare(h) === CANARY)) out.push({ job, ip, hosts });
    }
  }
  return out;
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
  const found = drops(log);
  for (const d of found) {
    const host = d.hosts.length ? d.hosts.map(bare).join(', ') : 'no lookup of it in the job\'s agent log';
    console.log(`${d.job}: ip address dropped: ${d.ip} (resolved for: ${host})`);
  }
  console.log(found.length ? `harden-runner-drops: run ${id}: ${found.length} refused connection(s) the canary does not explain` : `harden-runner-drops: run ${id}: no refused connection but the canary's`);
  return found.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
