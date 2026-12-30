import type { Viewport } from 'next'
import { Open_Sans } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { ColorSchemeScript } from '@mantine/core'
import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import '@/design-system/mantine/input-chrome.css'
import '@/design-system/mantine/pagination-chrome.css'
import '@/design-system/mantine/skeleton-chrome.css'
import '@/design-system/mantine/scrollarea-chrome.css'
import '@/design-system/mantine/slider-chrome.css'
import '@/design-system/mantine/notification-chrome.css'
import '@/design-system/mantine/range-date-picker-chrome.css'
import '@/design-system/mantine/typography-chrome.css'
import './globals.css'
import { MantineRootProvider } from '@/design-system/mantine/MantineRootProvider'
import { withoutAuthCallback } from '@/lib/analytics/beforeSend'

// Task 1200 Revision 2 (R2-1): the document of every root layout, once: the language layout (`[locale]/layout.tsx`, `<html lang>` is the language of the address) and the
// `/auth/*` pages' (`auth/layout.tsx`, `lang="sq"`). Next.js: a root layout "must define `<html>` and `<body>`" and every page needs one above it (`layout.md`). It reads
// no request API: a root layout that does makes every route dynamic (`production-checklist.md`).
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

// Open Sans: the single project font (Outfit retired 2026-06-27 — no Cyrillic glyphs; Task 506).
// Full Latin + Cyrillic + Cyrillic-ext subsets ensure uk (Ukrainian) text renders at the correct
// weight (fw500 labels visible) instead of falling back to a system font with no medium glyph.
// Exposed as --font-open-sans; globals.css wires it to --font-sans/--font-heading for app + Mantine.
const sans = Open_Sans({ subsets: ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'], variable: '--font-open-sans', display: 'swap' })

// `suppressHydrationWarning` is the one exception of `eslint.config.mjs` and `scripts/governance/scan-ssr.mjs`: Mantine's `ColorSchemeScript` sets
// `data-mantine-color-scheme` on `<html>` before hydration (https://mantine.dev/guides/next/), a single attribute that is unavoidably different (react.dev, `hydrateRoot`).
export function RootDocument({ lang, closeLabel, children }: { lang: string; closeLabel: string; children: React.ReactNode }) {
  return (
    <html lang={lang} suppressHydrationWarning className={sans.variable} data-scroll-behavior="smooth">
      <head>
        {/* Mantine color-scheme script — prevents flash of wrong color scheme (FOUC).
            Must be the first script in <head>, before any CSS or body content. */}
        <ColorSchemeScript defaultColorScheme="light" />
        {/* Cloudinary CDN preconnect — eliminates DNS+TCP+TLS overhead before
            the browser encounters the first Cloudinary image URL in the body.
            Most critical for the gallery LCP candidate on listing detail pages.
            Placed in explicit <head> so it appears in raw HTML before any JS. */}
        <link rel="preconnect" href="https://res.cloudinary.com" crossOrigin="" />
        <link rel="dns-prefetch" href="https://res.cloudinary.com" />
      </head>
      <body>
        <MantineRootProvider closeLabel={closeLabel}>{children}</MantineRootProvider>
        <Analytics beforeSend={withoutAuthCallback} />
        <SpeedInsights beforeSend={withoutAuthCallback} />
      </body>
    </html>
  )
}
