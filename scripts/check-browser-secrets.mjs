#!/usr/bin/env node
/**
 * check-browser-secrets.mjs — the secrets of the pages that carry a credential leave by no browser channel they may not use (Task 1129).
 *
 * WHY: five entries hold a credential in their address (the recovery page and `/auth/confirm` a `token_hash`, the e-mail change page a `token`, the Google callback an ID token in the
 * fragment, `/auth/callback` an authorization code). Task 1126 follows secrets through the server code only; no test opened these pages in a browser and looked where their secrets went. On CI's build the telemetry did not
 * even run: the Vercel scripts are served only by Vercel and send nothing to an automated browser, and the client Sentry has no DSN.
 *
 * TWO MODES
 *   --receive <file>  an HTTP server on 127.0.0.1:8969 only. Every POST (path, headers, body; a gzip body decoded) is one JSON line of <file>; it answers 200, and a CORS
 *                     preflight with the Access-Control-Allow headers. CI's click-shield build sends the client Sentry here (`NEXT_PUBLIC_SENTRY_DSN`), and the server mirrors every
 *                     finished Sentry envelope here (`SENTRY_SPOTLIGHT`, `@sentry/node`, after `beforeSend`).
 *   (no argument)     the check, on the running production build (BASE_URL, the Supabase variables, SYNTHETIC_RUN_LOG, SERVER_LOG, TELEMETRY_CAPTURE):
 *     1. one synthetic user of the development project (`createRun().makeUser` of `src/tests/integration/fixtures.ts`, which refuses any other target);
 *     2. Chromium with a user agent without "Headless" and `navigator.webdriver` false, the two Vercel scripts answered with the bytes Vercel's CDN serves (fetched once), every
 *        other `/_vercel/` request answered 200, and every request of the page recorded (address, headers with `Referer`, body);
 *     3. planted values prove each channel is captured: `/en?zzplant=<v1>` (Analytics, Speed Insights, server Sentry), a thrown page error with <v2> (client Sentry), and
 *        `fetch('https://plant.invalid/?<v3>')` (another request, aborted after it is recorded);
 *     4. flows with real one-time tokens: B1 recovery (a new password submitted, the success state), B2 magic link through `/auth/confirm` (a session cookie, `/sq`), B3 the e-mail
 *        change page with a synthetic token (its error state), B4 the Google callback with a synthetic ID token in the fragment (the fragment removed), B5 `/auth/callback` with a
 *        synthetic authorization code (the login page with `auth_callback_failed`); each page is left by a navigation, so Speed Insights sends;
 *     5. the judgment: Analytics, Speed Insights, the client and server Sentry envelopes and the server log hold no secret; any other request holds one only when it goes to the
 *        site's or the Supabase origin; every planted value is found; a leak on the known-leak list (O1126-2) is reported as known, and an entry that no longer leaks fails;
 *     6. the user is removed by `run.cleanup()` whether the check passed or failed.
 *   The output names channel, secret kind and host, never a value.
 *
 * Usage (CI, the click-shield job):
 *   node scripts/check-browser-secrets.mjs --receive "$RUNNER_TEMP/telemetry.ndjson" &
 *   BASE_URL=http://127.0.0.1:3000 SERVER_LOG=server.log TELEMETRY_CAPTURE="$RUNNER_TEMP/telemetry.ndjson" node scripts/check-browser-secrets.mjs
 */

import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { assertLocalBase } from './check-signed-in-pages.mjs';
import { isEntryPoint } from './lib/entry-point.mjs';
import { redactSensitive } from './lib/redact-log.mjs';
import { findSecret } from '../src/tests/integration/secretForms.ts';
import { sessionCookieOptions } from '../src/lib/auth/sessionCookie.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The receiver binds the loopback address only: nothing outside the runner reaches it. */
export const RECEIVER_HOST = '127.0.0.1';
export const RECEIVER_PORT = 8969;

/** The two Vercel scripts the site loads in production (`@vercel/analytics` 2.0.1, `@vercel/speed-insights` 2.0.0), and the CDN copies that are the same bytes. */
export const VERCEL_SCRIPTS = {
  '/_vercel/insights/script.js': 'https://va.vercel-scripts.com/v1/script.js',
  '/_vercel/speed-insights/script.js': 'https://va.vercel-scripts.com/v1/speed-insights/script.js',
};

/**
 * Leaks the check has found and Opus has numbered (O1126-2: each leak or group of leaks is a task of its own). An entry is `{ task: 'Task <n>', channel, kind, host }`; it keeps that
 * leak out of the failures, and fails once the leak is gone, so the list only shrinks.
 * @type {{ task: string, channel: string, kind: string, host: string }[]}
 */
export const KNOWN_LEAKS = [];

/**
 * Every file of `src` that reads a credential from its address (Task 1147), the parameter it reads and the flow of the check that opens it. `scripts/__tests__/address-credentials.test.ts`
 * derives the files from the source and fails when they differ from this list or a `flow` is no flow of the check.
 * @type {{ file: string, param: 'code' | 'token_hash' | 'token' | 'fragment', flow: string }[]}
 */
export const ADDRESS_CREDENTIAL_ENTRIES = [
  { file: 'src/app/[locale]/(site)/auth/reset-password/page.tsx', param: 'token_hash', flow: 'B1 recovery' },
  { file: 'src/app/auth/confirm/route.ts', param: 'token_hash', flow: 'B2 magic link' },
  { file: 'src/app/[locale]/(site)/auth/verified/page.tsx', param: 'token_hash', flow: 'B2 magic link' },
  { file: 'src/app/[locale]/(site)/auth/confirm-email/page.tsx', param: 'token', flow: 'B3 e-mail change' },
  { file: 'src/app/auth/google/callback/GoogleCallbackRelay.tsx', param: 'fragment', flow: 'B4 Google callback' },
  { file: 'src/app/auth/callback/route.ts', param: 'code', flow: 'B5 auth callback' },
];

/** @typedef {{ channel: string, host: string, origin: string, text: string }} Unit */
/** @typedef {{ channel: string, kind: string, host: string }} Leak */
/** @typedef {{ task: string, channel: string, kind: string, host: string }} KnownLeak */

// ── Recorded text ────────────────────────────────────────────────────────────

/** A request or POST body as text; a gzip body (by its header or its magic bytes) is decoded first. */
export function decodeBody(body, headers = {}) {
  if (body === undefined || body === null) return '';
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  if (buffer.length === 0) return '';
  const encoding = String(headers['content-encoding'] ?? '').toLowerCase();
  if (encoding.includes('gzip') || (buffer[0] === 0x1f && buffer[1] === 0x8b)) {
    try {
      return gunzipSync(buffer).toString('utf8');
    } catch {
      // not gzip after all: read as it is
    }
  }
  return buffer.toString('utf8');
}

/** The channel of a browser request: a Vercel beacon (not the script itself), the receiver (client Sentry), or any other request. */
function channelOfRequest(url, { base, receiver }) {
  if (url.origin === new URL(base).origin) {
    if (url.pathname.startsWith('/_vercel/insights/') && url.pathname !== '/_vercel/insights/script.js') return 'analytics';
    if (url.pathname.startsWith('/_vercel/speed-insights/') && url.pathname !== '/_vercel/speed-insights/script.js') return 'speed-insights';
  }
  if (url.origin === new URL(receiver).origin) return 'client-sentry';
  return 'other';
}

/**
 * @param {{ method: string, url: string, headers: Record<string, string>, body?: Buffer | string | null }[]} records every request of the page
 * @param {{ base: string, receiver: string }} context
 * @returns {Unit[]} one unit per request: its address, every header (the `Referer` too) and its body. A request to the site's own origin leaves out its `Cookie` header (Revision 1,
 *   R1-1): the browser attaches the site's cookies, the session cookie included, to every same-origin request, the Vercel beacons too, so the cookie is not a secret the request sends.
 */
export function unitsOfRequests(records, context) {
  const siteOrigin = new URL(context.base).origin;
  return records.map((record) => {
    const url = new URL(record.url);
    const headers = record.headers ?? {};
    const sent = Object.entries(headers).filter(([name]) => !(url.origin === siteOrigin && name.toLowerCase() === 'cookie'));
    const text = [`${record.method} ${record.url}`, ...sent.map(([name, value]) => `${name}: ${value}`), decodeBody(record.body, headers)].join('\n');
    return { channel: channelOfRequest(url, context), host: url.host, origin: url.origin, text };
  });
}

/**
 * The receiver's lines: the server mirrors its envelopes to `/stream` (Spotlight), the client Sentry posts to its DSN's envelope path. A line that is not JSON is a unit of its own
 * (`capture`), so it fails as unreadable rather than being skipped; a last line without its newline is still being written and is left out.
 * @returns {Unit[]}
 */
export function unitsOfTelemetry(text, receiver) {
  const { host, origin } = new URL(receiver);
  const lines = String(text).split('\n').slice(0, -1).filter((line) => line.trim() !== '');
  return lines.map((line) => {
    try {
      const entry = JSON.parse(line);
      const channel = String(entry.path ?? '').startsWith('/stream') ? 'server-sentry' : 'client-sentry';
      return { channel, host, origin, text: [entry.path, JSON.stringify(entry.headers ?? {}), String(entry.body ?? '')].join('\n') };
    } catch {
      return { channel: 'capture', host, origin, text: line };
    }
  });
}

/** @returns {Unit[]} one unit per line of the server's log */
export function unitsOfServerLog(text) {
  return String(text).split('\n').filter((line) => line !== '').map((line) => ({ channel: 'server-log', host: 'server', origin: 'server', text: line }));
}

// ── The judgment ─────────────────────────────────────────────────────────────

export const CHANNELS = ['analytics', 'speed-insights', 'client-sentry', 'server-sentry', 'server-log', 'other'];

const sameLeak = (a, b) => a.channel === b.channel && a.kind === b.kind && a.host === b.host;

/**
 * @param {{ units: Unit[], secrets: { kind: string, value: string | undefined | null }[], planted: Record<string, string>, allowedOrigins: string[], knownLeaks?: KnownLeak[] }} input
 *   `planted`: the value each channel must hold (a channel without one is not checked for it); `allowedOrigins`: where the `other` channel may carry a secret.
 * @returns {{ ok: boolean, leaks: Leak[], known: KnownLeak[], stale: KnownLeak[], missingPlanted: string[], unreadable: number, counts: Record<string, { units: number, planted: number }> }}
 */
export function judge({ units, secrets, planted, allowedOrigins, knownLeaks = KNOWN_LEAKS }) {
  /** @type {Leak[]} */
  const found = [];
  for (const unit of units) {
    if (unit.channel === 'other' && allowedOrigins.includes(unit.origin)) continue;
    for (const { kind, value } of secrets) {
      if (typeof value !== 'string' || value === '' || !findSecret(unit.text, value)) continue;
      const leak = { channel: unit.channel, kind, host: unit.host };
      if (!found.some((other) => sameLeak(other, leak))) found.push(leak);
    }
  }
  const known = knownLeaks.filter((entry) => found.some((leak) => sameLeak(leak, entry)));
  const stale = knownLeaks.filter((entry) => !found.some((leak) => sameLeak(leak, entry)));
  const leaks = found.filter((leak) => !knownLeaks.some((entry) => sameLeak(leak, entry)));

  const counts = {};
  for (const channel of CHANNELS) {
    const own = units.filter((unit) => unit.channel === channel);
    const value = planted[channel];
    counts[channel] = { units: own.length, planted: value ? own.filter((unit) => findSecret(unit.text, value)).length : 0 };
  }
  const missingPlanted = Object.keys(planted).filter((channel) => (counts[channel]?.planted ?? 0) === 0);
  const unreadable = units.filter((unit) => unit.channel === 'capture').length;
  return { ok: leaks.length === 0 && stale.length === 0 && missingPlanted.length === 0 && unreadable === 0, leaks, known, stale, missingPlanted, unreadable, counts };
}

/** The lines of the report: counts, then each failure as channel, kind and host. It is built from the judgment only, which holds no value. */
export function formatReport(result) {
  const lines = CHANNELS.map((channel) => `${channel}: ${result.counts[channel]?.units ?? 0} units, ${result.counts[channel]?.planted ?? 0} with the planted value`);
  for (const leak of result.leaks) lines.push(`FAIL leak: ${leak.channel} ${leak.kind} ${leak.host}`);
  for (const entry of result.known) lines.push(`known leak (${entry.task}): ${entry.channel} ${entry.kind} ${entry.host}`);
  for (const entry of result.stale) lines.push(`FAIL known leak of ${entry.task} no longer leaks (${entry.channel} ${entry.kind} ${entry.host}): remove it from KNOWN_LEAKS`);
  for (const channel of result.missingPlanted) lines.push(`FAIL planted value not found in ${channel}`);
  if (result.unreadable > 0) lines.push(`FAIL ${result.unreadable} lines of the telemetry capture could not be read`);
  return lines;
}

// ── The receiver ─────────────────────────────────────────────────────────────

/** Starts the receiver; resolves with the listening server. */
export function startReceiver({ file, host = RECEIVER_HOST, port = RECEIVER_PORT }) {
  const server = http.createServer((request, response) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': String(request.headers['access-control-request-headers'] ?? 'content-type'),
    };
    if (request.method === 'OPTIONS') {
      response.writeHead(200, cors);
      response.end();
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, cors);
      response.end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      appendFileSync(file, `${JSON.stringify({ path: request.url, headers: request.headers, body: decodeBody(Buffer.concat(chunks), request.headers) })}\n`);
      response.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      response.end('{}');
    });
    request.on('error', () => {
      response.writeHead(400, cors);
      response.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

// ── The check ────────────────────────────────────────────────────────────────

const NAVIGATION_TIMEOUT_MS = 60_000;
const SETTLE_MS = 3_000; // after the load event: the Vercel scripts load and send, the client Sentry sends
const SERVER_FLUSH_MS = 30_000; // the server's span buffer flushes every 5 s (`@sentry/core` spanBuffer); the planted value is awaited up to this long
const errorText = (error) => String(error?.message ?? error);
const sizeOf = (file) => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};
/** what a file holds after `offset`: only what this check caused, not the earlier steps of the job */
const readFrom = (file, offset) => {
  try {
    const all = readFileSync(file);
    return all.subarray(Math.min(offset, all.length)).toString('utf8');
  } catch {
    return '';
  }
};

/** The fixtures, loaded as `check-signed-in-pages.mjs` loads them: `tsx` for TypeScript and `@/`, the Vitest stub for `server-only`. */
async function loadFixtures() {
  const { register: registerTsx } = await import('tsx/cjs/api');
  registerTsx();
  const stub = path.join(REPO_ROOT, 'src/tests/server-only-stub.ts');
  const resolveFilename = Module._resolveFilename;
  Module._resolveFilename = function resolveServerOnly(request, ...rest) {
    return request === 'server-only' ? stub : resolveFilename.call(this, request, ...rest);
  };
  return createRequire(import.meta.url)(path.join(REPO_ROOT, 'src/tests/integration/fixtures.ts'));
}

/** The session the `@supabase/ssr` auth cookie holds, read by the library that writes it. */
async function sessionOfCookies(env, cookies) {
  const { createServerClient } = await import('@supabase/ssr');
  const client = createServerClient(env.url, env.anonKey, {
    // the build under test is the production one: its session cookie has the `__Host-` name (Task 1119 AC7)
    cookieOptions: sessionCookieOptions(env.url, true),
    cookies: { getAll: () => cookies.map(({ name, value }) => ({ name, value })), setAll: () => {} },
  });
  const { data } = await client.auth.getSession();
  return data.session ?? null;
}

const randomWord = (prefix) => `${prefix}${randomBytes(8).toString('hex')}`;

async function runCheck() {
  const base = assertLocalBase(process.env.BASE_URL ?? 'http://127.0.0.1:3000');
  const telemetryFile = process.env.TELEMETRY_CAPTURE;
  const serverLogFile = process.env.SERVER_LOG;
  if (!telemetryFile || !serverLogFile) throw new Error('set TELEMETRY_CAPTURE and SERVER_LOG');
  const offsets = { telemetry: sizeOf(telemetryFile), log: sizeOf(serverLogFile) };
  const receiver = `http://${RECEIVER_HOST}:${RECEIVER_PORT}`;
  const messages = JSON.parse(readFileSync(path.join(REPO_ROOT, 'messages/en.json'), 'utf8'));
  const messagesSq = JSON.parse(readFileSync(path.join(REPO_ROOT, 'messages/sq.json'), 'utf8'));

  /** @type {{ kind: string, value: string }[]} */
  const secrets = [];
  const emit = (line) => console.log(redactSensitive(line, secrets.map((secret) => secret.value)));

  const scripts = {};
  for (const [local, cdn] of Object.entries(VERCEL_SCRIPTS)) {
    const answer = await fetch(cdn);
    if (!answer.ok) throw new Error(`the Vercel script ${cdn} answered ${answer.status}`);
    scripts[local] = Buffer.from(await answer.arrayBuffer());
  }

  const { chromium } = await import('playwright');
  const fixtures = await loadFixtures();
  const run = fixtures.createRun();
  const planted = { v1: randomWord('zzplant1'), v2: randomWord('zzplant2'), v3: randomWord('zzplant3') };
  const records = [];
  const flows = [];
  let browser = null;
  let checkError = null;
  try {
    const user = await run.makeUser('browser_secrets');
    secrets.push({ kind: 'e-mail address', value: user.email });
    const supabaseOrigin = new URL(run.env.url).origin;

    browser = await chromium.launch({ args: ['--disable-quic'] });
    const probe = await browser.newPage();
    const userAgent = (await probe.evaluate(() => navigator.userAgent)).replace(/HeadlessChrome/g, 'Chrome');
    await probe.close();
    const context = await browser.newContext({ userAgent });
    // both Vercel scripts start with `if (navigator.webdriver || navigator.userAgent.includes("Headless")) return`
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
    });
    let cookiesAtPasswordUpdate = null;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = await request.allHeaders();
      records.push({ method: request.method(), url: request.url(), headers, body: request.postDataBuffer() });
      if (url.origin === base && scripts[url.pathname]) {
        await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: scripts[url.pathname] });
      } else if (url.origin === base && url.pathname.startsWith('/_vercel/')) {
        await route.fulfill({ status: 200, body: '' });
      } else if (url.hostname === 'plant.invalid') {
        await route.abort('blockedbyclient');
      } else {
        // B1 signs out right after its success state; the session cookie is read while the page waits for its password update
        if (request.method() === 'PUT' && url.origin === supabaseOrigin && url.pathname === '/auth/v1/user') cookiesAtPasswordUpdate = await context.cookies(base);
        await route.continue();
      }
    });
    const page = await context.newPage();
    const open = async (address) => {
      const response = await page.goto(`${base}${address}`, { waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS });
      await page.waitForTimeout(SETTLE_MS);
      return response;
    };
    const flow = async (name, body) => {
      try {
        const outcome = await body();
        flows.push({ name, ok: true, outcome });
      } catch (error) {
        flows.push({ name, ok: false, outcome: errorText(error) });
      }
    };

    // planted values: one per channel
    await open(`/en?zzplant=${planted.v1}`);
    await page.evaluate((value) => {
      setTimeout(() => {
        throw new Error(`zzplant ${value}`);
      }, 0);
    }, planted.v2);
    await page.evaluate((value) => fetch(`https://plant.invalid/?${value}`).catch(() => {}), planted.v3);
    await page.waitForTimeout(SETTLE_MS);

    await flow('B1 recovery', async () => {
      const link = await run.admin.auth.admin.generateLink({ type: 'recovery', email: user.email });
      const hash = link.data?.properties?.hashed_token;
      if (link.error || !hash) throw new Error('the recovery link could not be generated');
      secrets.push({ kind: 'recovery token', value: hash });
      const password = `Zz!${randomBytes(12).toString('hex')}9a`;
      secrets.push({ kind: 'new password', value: password });
      await open(`/en/auth/reset-password?token_hash=${encodeURIComponent(hash)}&type=recovery`);
      await page.fill('#new-password', password);
      await page.click('button[type="submit"]');
      await page.getByText(messages.auth.reset_password_success_title).waitFor({ timeout: NAVIGATION_TIMEOUT_MS });
      const session = cookiesAtPasswordUpdate ? await sessionOfCookies(run.env, cookiesAtPasswordUpdate) : null;
      if (!session) throw new Error('no session cookie while the password was updated');
      secrets.push({ kind: 'access token', value: session.access_token }, { kind: 'refresh token', value: session.refresh_token });
      await page.waitForTimeout(SETTLE_MS);
      return 'the success state';
    });

    await flow('B2 magic link', async () => {
      const link = await run.admin.auth.admin.generateLink({ type: 'magiclink', email: user.email });
      const hash = link.data?.properties?.hashed_token;
      if (link.error || !hash) throw new Error('the magic link could not be generated');
      secrets.push({ kind: 'magic-link token', value: hash });
      await open(`/auth/confirm?token_hash=${encodeURIComponent(hash)}&type=magiclink&next=/sq`);
      // the link opens the confirmation page, and only its button spends the token (owner, 2026-12-13)
      await page.click('button[type="submit"]');
      await page.waitForURL((url) => !url.pathname.endsWith('/auth/verified'), { timeout: NAVIGATION_TIMEOUT_MS });
      const finalPath = new URL(page.url()).pathname;
      if (finalPath !== '/sq') throw new Error(`the confirmation ended on ${finalPath}`);
      const session = await sessionOfCookies(run.env, await context.cookies(base));
      if (!session) throw new Error('no session cookie after the confirmation');
      secrets.push({ kind: 'access token', value: session.access_token }, { kind: 'refresh token', value: session.refresh_token });
      return 'a session cookie, /sq';
    });

    await flow('B3 e-mail change', async () => {
      const token = randomWord('zzemailchange');
      secrets.push({ kind: 'e-mail change token', value: token });
      await open(`/sq/auth/confirm-email?token=${token}`);
      // the link opens the confirmation page, and only its button spends the token (owner, 2026-12-13)
      await page.click('button[type="submit"]');
      await page.getByText(messagesSq.auth.confirm_email_error_title).waitFor({ timeout: NAVIGATION_TIMEOUT_MS });
      return 'the error state';
    });

    await flow('B4 Google callback', async () => {
      const idToken = `${randomWord('zzidtoken')}.${randomWord('')}.${randomWord('')}`;
      secrets.push({ kind: 'ID token', value: idToken });
      await open(`/auth/google/callback#id_token=${idToken}`);
      if (page.isClosed()) return 'the window closed';
      if (page.url().includes('#')) throw new Error('the fragment is still in the address');
      return 'the fragment removed';
    });

    await flow('B5 auth callback', async () => {
      const code = randomWord('zzauthcode');
      secrets.push({ kind: 'authorization code', value: code });
      const response = await open(`/auth/callback?code=${code}&next=/sq`);
      // the callback's own redirect is judged: B2 leaves a session, so the login page itself goes on to the cabinet
      const chain = [];
      for (let request = response ? response.request() : null; request; request = request.redirectedFrom()) chain.unshift(request);
      const callback = chain.find((request) => new URL(request.url()).pathname === '/auth/callback');
      const target = callback?.redirectedTo() ? new URL(callback.redirectedTo().url()) : null;
      if (!target || target.pathname !== '/sq/auth/login' || target.searchParams.get('error') !== 'auth_callback_failed') {
        throw new Error(`the callback redirected to ${target ? target.pathname : 'nothing'}; the chain: ${chain.map((request) => new URL(request.url()).pathname).join(' > ')}`);
      }
      return 'the callback redirected to the login page with auth_callback_failed';
    });

    // the last page is left by a navigation too, so Speed Insights sends for it
    if (!page.isClosed()) await open('/en');
    await context.close();
  } catch (error) {
    checkError = error;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  // the server mirrors its envelopes when its span buffer flushes: wait for the planted value, at most SERVER_FLUSH_MS
  const plantedOf = { analytics: planted.v1, 'speed-insights': planted.v1, 'server-sentry': planted.v1, 'client-sentry': planted.v2, other: planted.v3 };
  const deadline = Date.now() + SERVER_FLUSH_MS;
  while (Date.now() < deadline && !unitsOfTelemetry(readFrom(telemetryFile, offsets.telemetry), receiver).some((unit) => unit.channel === 'server-sentry' && unit.text.includes(planted.v1))) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 1_000));
  }
  await new Promise((resolveWait) => setTimeout(resolveWait, 6_000)); // one more flush for the envelopes of the last flows

  let cleanup;
  try {
    cleanup = await run.cleanup();
  } catch (error) {
    cleanup = { verified: false, remaining: -1, errors: [`clean-up threw: ${errorText(error)}`] };
  }

  const units = [
    ...unitsOfRequests(records, { base, receiver }),
    ...unitsOfTelemetry(readFrom(telemetryFile, offsets.telemetry), receiver),
    ...unitsOfServerLog(readFrom(serverLogFile, offsets.log)),
  ];
  const result = judge({ units, secrets, planted: plantedOf, allowedOrigins: [base, new URL(run.env.url).origin] });

  if (checkError) emit(`ERROR the check stopped: ${errorText(checkError)}`);
  for (const { name, ok, outcome } of flows) emit(ok ? `PASS ${name}: ${outcome}` : `FAIL ${name}: ${outcome}`);
  for (const line of formatReport(result)) emit(line);
  emit(`clean-up: ${cleanup.verified ? 'verified' : 'NOT verified'}, ${cleanup.remaining < 0 ? '?' : cleanup.remaining} rows left`);
  for (const error of cleanup.errors ?? []) emit(`  clean-up error: ${error}`);

  const ok = checkError === null && flows.length === 5 && flows.every((entry) => entry.ok) && result.ok && cleanup.verified === true;
  emit(ok ? 'browser secrets: passed' : 'browser secrets: FAILED');
  return ok ? 0 : 1;
}

// Importing this module (the unit test) starts nothing: run only when it is the entry point.
if (isEntryPoint(import.meta.url)) {
  const [mode, file] = process.argv.slice(2);
  if (mode === '--receive') {
    if (!file) {
      console.error('browser secrets: --receive needs a file');
      process.exit(1);
    }
    startReceiver({ file }).then(
      () => console.log(`browser secrets: the receiver listens on ${RECEIVER_HOST}:${RECEIVER_PORT}`),
      (error) => {
        console.error(`browser secrets: the receiver could not start: ${errorText(error)}`);
        process.exit(1);
      },
    );
  } else {
    runCheck().then(
      (code) => process.exit(code),
      (error) => {
        console.error(`browser secrets: the check crashed: ${redactSensitive(errorText(error))}`);
        process.exit(1);
      },
    );
  }
}
