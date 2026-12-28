// This file configures the initialization of Sentry on the client.
// The added config here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { GOOGLE_IDENTITY_SCRIPT_URL } from "@/lib/auth/googleIdentity";
import { NAVIGATION_START_EVENT } from "@/lib/navigation/navigationStart";
import { SENTRY_DATA_COLLECTION, SENTRY_TRACES_SAMPLE_RATE, scrubSentryEvent, scrubSentryLog, scrubSentrySpan } from "@/lib/security/sentryScrub";

// Task 987 R1-6 (Sentry issue LERO-AL-2J): an error thrown inside Google's One Tap script (`GOOGLE_IDENTITY_SCRIPT_URL`) is Google's, not ours. The Next.js client rewrites every frame
// address to `app://<path>` (`clientNormalizationIntegration.js`, "Turn `<origin>/<path>/_next/static/...` into `app:///_next/static/...`"), so the script's frames read `app:///gsi/client`
// and count as "In App". `denyUrls` would look at the innermost frame only and drop an error that our code called into the script; this checks every frame.
const GOOGLE_SCRIPT_ADDRESSES = [`app://${new URL(GOOGLE_IDENTITY_SCRIPT_URL).pathname}`, GOOGLE_IDENTITY_SCRIPT_URL];

function isGoogleScriptFrame(filename: unknown): boolean {
  return typeof filename === "string" && GOOGLE_SCRIPT_ADDRESSES.some((address) => filename === address || filename.startsWith(`${address}?`) || filename.startsWith(`${address}#`));
}

type StackFrame = { filename?: string; function?: string };
type ExceptionValue = { mechanism?: { type?: string }; stacktrace?: { frames?: StackFrame[] } };

// Sentry issue LERO-AL-2T: when the script's own XHR handler throws, the outermost frames (the first of the list) are Sentry's wrappers of that handler: `wrap` (`@sentry/browser` helpers.js),
// whose name a build shortens, then the `apply` trap of its Proxy (`@sentry/browser-utils` xhr.js), whose name it keeps. They are left out up to that trap; a frame of ours comes after it and stays.
function framesInsideSentryWrappers({ mechanism, stacktrace }: ExceptionValue): StackFrame[] {
  const frames = stacktrace?.frames ?? [];
  if (mechanism?.type !== "auto.browser.browserapierrors.xhr.onreadystatechange") return frames;
  const trap = frames.slice(0, 2).findIndex(({ function: name }) => name === "apply" || name?.endsWith(".apply"));
  return frames.slice(trap + 1);
}

/** `true` when the event is an error with at least one stack frame and every frame of it, in every exception value, lies in Google's script (Sentry's own XHR wrappers aside) */
function isGoogleIdentityScriptError(event: { exception?: { values?: ExceptionValue[] } }): boolean {
  const frames = (event.exception?.values ?? []).flatMap(framesInsideSentryWrappers);
  return frames.length > 0 && frames.every((frame) => isGoogleScriptFrame(frame.filename));
}

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // The dev server sends nothing (owner, 2026-12-28): `next dev` sets NODE_ENV to `development`; a build sends as before.
  enabled: process.env.NODE_ENV !== "development",
  // Credentials never leave in a report (Task 923 Revision 7, finding S57; R66 (j)): cookies, authorization headers, request bodies and the one-time tokens in addresses are
  // removed, the application's own data (extra, contexts, exception values, spans, breadcrumbs) is walked at any depth, and logs and streamed spans are scrubbed too.
  // Sentry 11 streams spans and ignores `beforeSendTransaction` then (deprecated, "will be removed in v12"); `beforeSendSpan` is the hook (Task 987 Revision 1, MIGRATION.md "Replacing `beforeSendTransaction`").
  beforeSend: (event) => (isGoogleIdentityScriptError(event) ? null : scrubSentryEvent(event)),
  beforeSendSpan: (span) => scrubSentrySpan(span),
  beforeSendLog: (log) => scrubSentryLog(log),
  tracesSampleRate: SENTRY_TRACES_SAMPLE_RATE,
  // default PII is NOT collected (Task 923 R66 (j)); Sentry 11 removed `sendDefaultPii` and `enableLogs` (MIGRATION.md "Removed APIs"), so the v10 baseline is set with `dataCollection` (Task 987):
  // it collects request and response headers except those its denylist names, and no cookies, request bodies, user info or IP address; the scrubber removes the credential headers from events and spans
  dataCollection: SENTRY_DATA_COLLECTION,
});


// Task 1213: the router calls this inside its own transition; the navigation progress line (`MantineNavigationProgress`) hears the event, so the state it sets is part of that transition.
// The event carries no address; Sentry gets the same two arguments as before.
export const onRouterTransitionStart = (href: string, navigationType: string) => {
  window.dispatchEvent(new Event(NAVIGATION_START_EVENT));
  Sentry.captureRouterTransitionStart(href, navigationType);
};
