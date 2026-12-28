import { withSentryConfig } from '@sentry/nextjs/config';
import createNextIntlPlugin from 'next-intl/plugin'

import { usesSentryBuild } from './src/lib/build/sentryBuild'
import { SECURITY_HEADERS, TOKEN_PAGE_HEADER_RULES } from './src/lib/security/headers'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

const nextConfig = {
  allowedDevOrigins: ['192.168.20.252'],
  // Task 1116, owner decision O1116-3: AGENTS.md was deleted; without this, `next dev` writes it again when it detects an agent.
  agentRules: false,
  // Task 1269: `next dev` of this release can write an upgrade block for an agent into AGENTS.md; this switches it off.
  experimental: { agentUpgrade: false as const },
  // Task 1204: a received PDF is rebuilt in a Node Worker (src/modules/contacts/lib/pdfDisarm.worker.mjs) that Node loads as it is, so its library is never bundled.
  // The second package registers Sentry's module hooks by its own path. `withSentryConfig` keeps it out of the bundle, but only a Vercel build uses that; bundled in `next dev` and a local build,
  // it looked under `C:\ROOT` and Sentry recorded no spans of the server's libraries (next docs, serverExternalPackages: "use native Node.js `require`").
  // Task 1245: the preview of a PDF is drawn in its own Worker (src/modules/chats/lib/pdfPreview.worker.mjs), so its library is loaded by Node there as well.
  serverExternalPackages: ['@cantoo/pdf-lib', '@hyzyla/pdfium', '@sentry/server-runtime-injection'],
  // Task 1204: that Worker is started by path, so no import brings it or its library into the function. Next adds only the files these globs match, never what they
  // import: the list holds the Worker's two files and the packages it loads (pdfDecodeBudget.security.test.ts runs the Worker from a copy of these files alone).
  outputFileTracingIncludes: {
    '/api/email/inbound': [
      './src/modules/contacts/lib/pdfDisarm.worker.mjs',
      './src/modules/contacts/lib/pdfDecodeBudget.mjs',
      './node_modules/@cantoo/pdf-lib/package.json',
      './node_modules/@cantoo/pdf-lib/es/**/*',
      './node_modules/{culori,fflate,html-entities,node-html-better-parser,tslib}/**/*',
    ],
    // Task 1245: a file of a chat passes the same rebuild of a PDF (the files above), and a rebuilt PDF gets its preview from a second Worker
    '/api/chats/*/files': [
      './src/modules/contacts/lib/pdfDisarm.worker.mjs',
      './src/modules/contacts/lib/pdfDecodeBudget.mjs',
      './node_modules/@cantoo/pdf-lib/package.json',
      './node_modules/@cantoo/pdf-lib/es/**/*',
      './node_modules/{culori,fflate,html-entities,node-html-better-parser,tslib}/**/*',
      './src/modules/chats/lib/pdfPreview.worker.mjs',
      './node_modules/@hyzyla/pdfium/package.json',
      './node_modules/@hyzyla/pdfium/dist/index.esm.js',
      './vendor/pdfium-8230/{pdfium.js,pdfium.wasm}',
    ],
  },
  // No images config needed — AppImage delivers via direct Cloudinary URLs (no next/image proxy).
  // Task 923 R72 (g), changed by Task 952: Next 16 no longer runs ESLint in `next build` (and removed the `eslint` option), so the stop on a lint error is the `build` script itself,
  // `npm run lint && next build` (guarded by scripts/quality/build-lints.test.mjs); a Vercel build therefore stops on a lint error outside CI too.
  // `.github/workflows/ci.yml` still runs `npm run lint` as its own gate.
  // Security response headers on every route (Task 923 Revision 7, S7): no framing, no sniffing, no referrer leak, HTTPS only.
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }, ...TOKEN_PAGE_HEADER_RULES]
  },
}

const baseConfig = withNextIntl(nextConfig)

// Task 952 R1: Sentry (release and source-map upload) is used only on Vercel with a token, so a local `npm run build` with `.env.local` uploads nothing.
export default usesSentryBuild(process.env)
  ? withSentryConfig(baseConfig, {
      org: "lero-al",
      project: "lero-al",
      silent: !process.env.CI,
      widenClientFileUpload: true,
      // Next 16 builds with Turbopack (Task 952), so only Turbopack-capable Sentry options are set:
      //  - the jobs of vercel.json report to Sentry themselves (src/lib/cron/monitorCronJob.ts, Task 1259), so no automatic cron monitor is switched on;
      //  - `treeshake.removeDebugLogging` (`__SENTRY_DEBUG__ = false`) is dropped: it has no Turbopack form, and the `compiler.define` stand-in measured 152 bytes of 5.86 MB.
    })
  : baseConfig;