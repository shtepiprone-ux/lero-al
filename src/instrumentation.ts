import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // before Sentry starts (Task 1145): its console instrumentation then wraps the encoder and still receives the call's own arguments;
    // imported here, not at the top, because this file is also bundled for the edge runtime, which has no `node:util`
    const { installLogEncoding } = await import("./lib/security/logEncoding");
    installLogEncoding();
    await import("../sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
