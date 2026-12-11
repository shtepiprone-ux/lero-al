import { Box } from '@mantine/core'
import { setRequestLocale } from 'next-intl/server'
import { theme } from '@/design-system/mantine/theme'
import { AuthProvider } from '@/modules/auth/context/AuthContext'
import { Header } from '@/components/layout/Header'
import { Footer } from '@/components/layout/Footer'
import { WebVitalsReporter } from '@/components/shared/WebVitalsReporter'
import { PerformanceStoreInit } from '@/components/shared/PerformanceStoreInit'
import { PerfDevOverlay } from '@/components/shared/PerfDevOverlay'
import { getSettings } from '@/modules/admin/lib/settings'
import { isBrandImageUrl } from '@/lib/uploads/imageUrl'

// Task 1200: the frame of the cached guest pages (`src/app/[locale]/guest`, a guest's `/<locale>` rewritten by `src/proxy.ts`). It is `(site)/layout.tsx` for a visitor with no
// session: the same title, header, `main`, footer and performance components, with `AuthProvider initialUser={null}` and no `resolveSession()`. It reads nothing of the
// request (no cookie, no header, no session client), because the page is built once for everyone and kept by ISR; the settings come from the shared `unstable_cache`.
export { generateMetadata } from '../(site)/layout'

/** the settings, or none when the read fails: every value then falls back to what `main` showed (as `(site)/layout.tsx`) */
async function readSettings(keys: string[]): Promise<Record<string, string>> {
  try {
    return await getSettings(keys)
  } catch {
    return {}
  }
}

export default async function GuestLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params
  // the language comes from the address: next-intl would otherwise read it from the request's headers, which would make the page dynamic
  setRequestLocale(locale)
  const settings = await readSettings(['logo_url', 'site_name'])

  return (
    <AuthProvider initialUser={null}>
      <>
        <Header logoUrl={isBrandImageUrl(settings.logo_url) ? (settings.logo_url as string) : null} siteName={settings.site_name ?? 'Lero.al'} />
        <Box component="main" mih={`calc(100vh - ${theme.other!.boxSize!.mainViewportOffset})`}>
          {children}
        </Box>
        <Footer />
        <WebVitalsReporter />
        <PerformanceStoreInit />
        <PerfDevOverlay />
      </>
    </AuthProvider>
  )
}
