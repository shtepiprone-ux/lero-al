#!/usr/bin/env node
// The TLS watch (Task 1138): reads the certificate chain, keys, key-exchange groups and expiry of each host the
// project's users reach, and says what action is due. Run daily by .github/workflows/tls-watch.yml (a failed run e-mails
// the owner) and at every Claude Code session start by `owasp.mjs session` (the orchestrator reads the findings).
//
//   node scripts/quality/tls-watch.mjs [--json] [--inventory <file>] [label=host ...]
//
// One line per finding (`::warning::` / `::error::` in GitHub Actions); exit 1 when any finding is a fail, 0 otherwise,
// 2 when the arguments or the inventory cannot be read. A message names the label and the operator, never the host.
//
// Per host at most 4 handshakes, one after another, never retried: the default groups, then X25519, P-256 and X448
// alone. Each is a fresh TLS 1.3 handshake (no session, so no PSK) with certificate verification on; the socket is
// closed after the handshake without writing a byte, so no request reaches the service behind the host (owner,
// 2026-12-09: the Supabase Free plan's limits).
// OWASP Transport Layer Security: "Inspect certificate authority (CA) keys throughout the chain."; "Chrome plans to
// distrust chains containing a P-256 CA key on March 15, 2027"; "Replace P-256 server and mutual TLS client keys.";
// "Retire standalone P-256, X25519 and X448"; "alert on certificates that are close to expiry".
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { isEntryPoint } from '../lib/entry-point.mjs';

export const HYBRID = 'X25519MLKEM768';
export const RETIRED_GROUPS = ['X25519', 'P-256', 'X448'];
export const CHROME_DISTRUST = Date.parse('2027-03-15T00:00:00Z');
export const P256_FAIL_FROM = Date.parse('2027-02-15T00:00:00Z');
export const RENEWAL_DAYS = 14; // Vercel renews 14 to 30 days before expiry: less than 14 days left means it failed
const DAY = 86_400_000;
const TIMEOUT_MS = 10_000;
const LABEL = /^[a-z][a-z0-9-]{0,31}$/;
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** A value read from a certificate, safe for a log line and the agent's session text: only [A-Za-z0-9 .:-], at most 64
 *  characters (OWASP LLM Prompt Injection Prevention: "Check all hidden text, not only text that reads like an instruction."). */
export function clean(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9 .:-]/g, '').slice(0, 64);
}

/** One handshake: resolves { socket facts } or { error: code }; the socket is always closed, nothing is written. */
function handshake(host, ecdhCurve, connect, timeoutMs) {
  return new Promise((resolve) => {
    const options = { host, port: 443, servername: host, minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3', rejectUnauthorized: true };
    if (ecdhCurve) options.ecdhCurve = ecdhCurve;
    let socket = null;
    let timer = null;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(value);
    };
    timer = setTimeout(() => finish({ error: 'TIMEOUT' }), timeoutMs);
    try {
      socket = connect(options);
    } catch (e) {
      finish({ error: e?.code ?? 'CONNECT' });
      return;
    }
    socket.once('error', (e) => finish({ error: e?.code ?? 'ERROR' }));
    socket.once('secureConnect', () => {
      try {
        finish({ peer: socket.getPeerCertificate(true), key: socket.getEphemeralKeyInfo() ?? {} });
      } catch (e) {
        finish({ error: e?.code ?? 'READ' });
      }
    });
  });
}

/** The chain the server sent, leaf first: each certificate's common name, whether it is a CA, its curve or size, expiry. */
function chainOf(peer) {
  const out = [];
  for (let c = peer; c && Object.keys(c).length && out.length < 10; c = c.issuerCertificate === c ? null : c.issuerCertificate) {
    out.push({ cn: c.subject?.CN ?? '', ca: c.ca === true, curve: c.asn1Curve ?? null, bits: c.bits ?? null, validTo: c.valid_to ?? '' });
  }
  return out;
}

/** The handshakes of one host. `group` is the group the default handshake negotiated: Node names every classical group
 *  and gives `{}` for X25519MLKEM768 (measured with Node 22.22.3 and OpenSSL 3.5.6, 2026-12-09). */
export async function probe(label, host, { connect = tls.connect, timeoutMs = TIMEOUT_MS } = {}) {
  const first = await handshake(host, null, connect, timeoutMs);
  if (first.error) return { label, error: String(first.error), group: null, chain: [], groups: {} };
  const key = first.key;
  const group = key.name ?? (Object.keys(key).length === 0 ? HYBRID : null);
  const groups = {};
  for (const g of RETIRED_GROUPS) groups[g] = !(await handshake(host, g, connect, timeoutMs)).error;
  return { label, error: null, group, chain: chainOf(first.peer), groups };
}

/** What each host needs, as { level: 'fail' | 'warn', label, message }. */
export function assess(results, now = Date.now()) {
  const out = [];
  for (const r of results) {
    const who = `${r.label} (${r.operator ?? 'its operator'})`;
    const add = (level, message) => out.push({ level, label: r.label, message: `${who}: ${message}` });
    if (r.error) {
      // A Node error code only (ERR_TLS_CERT_ALTNAME_INVALID, ENOTFOUND, TIMEOUT): an error message may hold the host.
      add('fail', `the TLS 1.3 handshake failed (${/^[A-Z0-9_/]{1,64}$/.test(r.error) ? r.error : 'ERROR'}): tell the owner today`);
      continue;
    }
    const [leaf, ...rest] = r.chain ?? [];
    const leafTo = clean(leaf?.validTo);
    for (const ca of rest.filter((c) => c.ca && c.curve === 'prime256v1')) {
      const days = Math.max(0, Math.ceil((CHROME_DISTRUST - now) / DAY));
      add(now >= P256_FAIL_FROM ? 'fail' : 'warn', `CA ${clean(ca.cn)} has a P-256 key; ${days} days to 2027-03-15, when Chrome distrusts it; ` +
        `if it is still there after the leaf renews (valid to ${leafTo}), design the task that moves ${r.label} off this chain and tell the owner.`);
    }
    const left = (Date.parse(leaf?.validTo) - now) / DAY;
    if (!(left >= RENEWAL_DAYS)) add('fail', `the leaf certificate is valid to ${leafTo}, less than ${RENEWAL_DAYS} days: renewal failed: tell the owner today.`);
    if (leaf?.curve === 'prime256v1') add('warn', `the leaf key is P-256, held by ${r.operator ?? 'its operator'}.`);
    for (const g of RETIRED_GROUPS) if (r.groups?.[g] === true) add('warn', `a TLS 1.3 handshake offering only ${g} completes; the groups are held by ${r.operator ?? 'its operator'}.`);
    if (r.group !== HYBRID) add('fail', `the default handshake negotiated ${clean(r.group ?? 'an unnamed group')}, not ${HYBRID}: tell the owner.`);
  }
  return out;
}

/** The hosts to read: the inventory's, then each label=host argument. Throws on a malformed one, naming the label only. */
export function hostsOf(argv, read = (f) => readFileSync(f, 'utf8')) {
  const hosts = [];
  const i = argv.indexOf('--inventory');
  if (i >= 0) {
    if (!argv[i + 1]) throw new Error('--inventory needs a file');
    for (const h of JSON.parse(read(argv[i + 1])).hosts ?? []) hosts.push({ label: h.label, host: h.host, operator: h.operator });
  }
  for (const a of argv.filter((x, k) => !x.startsWith('--') && argv[k - 1] !== '--inventory')) {
    const at = a.indexOf('=');
    hosts.push({ label: at > 0 ? a.slice(0, at) : a, host: at > 0 ? a.slice(at + 1) : '' });
  }
  for (const h of hosts) {
    if (!LABEL.test(String(h.label))) throw new Error(`a label must match ${LABEL}`);
    if (!HOSTNAME.test(String(h.host))) throw new Error(`the host of ${h.label} is not a host name`);
    if (h.operator !== undefined && !/^[A-Za-z0-9 .-]{1,32}$/.test(String(h.operator))) throw new Error(`the operator of ${h.label} must match [A-Za-z0-9 .-]{1,32}`);
  }
  if (!hosts.length) throw new Error('no host: give --inventory <file> or label=host');
  return hosts;
}

async function main(argv) {
  let hosts;
  try {
    hosts = hostsOf(argv);
  } catch (e) {
    console.error(`tls-watch: ${e.message}`);
    return 2;
  }
  const results = await Promise.all(hosts.map(async (h) => ({ ...(await probe(h.label, h.host)), operator: h.operator })));
  const findings = assess(results);
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ findings })}\n`);
  } else {
    const gha = process.env.GITHUB_ACTIONS === 'true';
    for (const f of findings) console.log(gha ? `::${f.level === 'fail' ? 'error' : 'warning'}::${f.message}` : `${f.level} ${f.message}`);
    const n = (l) => findings.filter((f) => f.level === l).length;
    console.log(`tls-watch: ${hosts.length} host(s), ${n('fail')} fail, ${n('warn')} warn`);
  }
  return findings.some((f) => f.level === 'fail') ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(`tls-watch: ${e?.code ?? 'error'}`); process.exitCode = 2; });
}
