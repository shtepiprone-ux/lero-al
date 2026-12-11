import type { Viewport } from 'next'
import { Open_Sans } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { ColorSchemeScript } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, setRequestLocale } from 'next-intl/server'
import { notFound } from 'next/navigation'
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
import '../globals.css'
import { MantineRootProvider } from '@/design-system/mantine/MantineRootProvider'
import { withoutAuthCallback } from '@/lib/analytics/beforeSend'
import { routing } from '@/i18n/routing'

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

// Task 988 (owner decision O988-4): the language of every page, the site's (`(site)/layout.tsx` holds its header, footer and frame) and the admin's (`admin/layout.tsx`).
// Task 1200: and the ROOT layout: `<html lang>` is the language of the address, which a request header used to give (`src/app/layout.tsx`, which read `headers()`). A root
// layout that reads a request API makes every route dynamic (`production-checklist.md`); this one reads none, so a page may be cached (`guest/page.tsx`).
export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params

  if (!(routing.locales as readonly string[]).includes(locale)) {
    notFound()
  }

  // Tell next-intl which locale to use for this request tree.
  // Required when running without createMiddleware locale routing.
  setRequestLocale(locale)

  const messages = await getMessages()

  return (
    <html lang={locale} suppressHydrationWarning className={sans.variable} data-scroll-behavior="smooth">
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
        <MantineRootProvider>
          <NextIntlClientProvider locale={locale} messages={messages}>
            {children}
          </NextIntlClientProvider>
        </MantineRootProvider>
        <Analytics beforeSend={withoutAuthCallback} />
        <SpeedInsights beforeSend={withoutAuthCallback} />
      </body>
    </html>
  )
}
