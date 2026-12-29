'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useRouter, usePathname } from 'next/navigation'
import { useState, useEffect } from 'react'
import { useUser } from '@/modules/auth/hooks/useUser'
import { toast } from '@/lib/toast'
import { useGoogleOneTap } from '@/lib/auth/useGoogleOneTap'
import { forgetRememberedGoogleAccount, readRememberedGoogleAccount, type RememberedGoogleAccount } from '@/lib/auth/rememberedGoogleAccount'
import { completeGoogleSignIn, openStoredDestination } from '@/modules/auth/lib/googleSignIn'
import { setAccountLocale } from '@/modules/admin/actions/locale'
import { adminHref } from '@/lib/auth/adminPages'
import { HeaderView } from '@/components/layout/HeaderView'
import { AuthSheet, type AuthView } from '@/modules/auth/components/AuthSheet'
import { AUTH_SHEET_EVENT, AUTH_SHEET_CLOSED_EVENT } from '@/lib/auth/authSheet'
import { NotificationBell } from '@/modules/notifications/components/NotificationBell'
import { ChatHeaderButton } from '@/modules/chats/components/ChatHeaderButton'
import { resolvePostSignOutPath } from '@/lib/auth/postSignOut'

/** Task 989: `logoUrl` is the saved logo the site layout accepted (`isBrandImageUrl`), `siteName` its text alternative; both go to `HeaderView` unchanged. */
export function Header({ logoUrl = null, siteName }: { logoUrl?: string | null; siteName?: string } = {}) {
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()

  const t = useTranslations('auth')

  const { user, status, signOut, isSigningOut } = useUser()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [authView, setAuthView] = useState<AuthView>('login')
  // The Google account this device remembers (Task 927 Amendment 5): read on every opening, so the sheet shows Welcome back for a returning person.
  const [googleAccount, setGoogleAccount] = useState<RememberedGoogleAccount | null>(null)

  // One Tap for a guest, never over the open sheet. A sign-in through it opens the stored destination; a refusal is a toast and nothing else.
  async function handleOneTap(result: { credential: string; nonce: string }) {
    const errorKey = await completeGoogleSignIn(result, () => setAccountLocale(locale))
    if (errorKey) {
      toast.error(t(errorKey as Parameters<typeof t>[0]))
      return
    }
    openStoredDestination(router)
  }
  useGoogleOneTap({
    clientId: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
    // Not while a sign-out is on its way: the change of path would cancel that prompt, and Google logs the aborted FedCM request
    guest: status === 'unauthenticated' && !isSigningOut,
    sheetOpen: authOpen,
    onCredential: handleOneTap,
  })

  // Hold the pre-sign-out user across the ~0.5s window between the auth-state commit and the
  // post-sign-out page arriving (Task 876, F4): "adjust state while rendering" (React-documented
  // pattern) — while isSigningOut, the header keeps rendering the last real user instead of
  // following `user` straight to null. Released the instant the sign-out transition commits.
  const [heldUser, setHeldUser] = useState(user)
  if (!isSigningOut && heldUser !== user) setHeldUser(user)
  const headerUser = isSigningOut ? heldUser : user

  function openAuthSheet(view: AuthView) {
    setGoogleAccount(readRememberedGoogleAccount())
    setAuthView(view)
    setAuthOpen(true)
  }

  // Global listener: any component can call openAuthSheet() from @/lib/auth/authSheet
  // to open this drawer without prop drilling or a context provider.
  useEffect(() => {
    function handleGlobalOpen(e: Event) {
      const view = (e as CustomEvent<{ view: AuthView }>).detail?.view ?? 'login'
      openAuthSheet(view)
    }
    window.addEventListener(AUTH_SHEET_EVENT, handleGlobalOpen)
    return () => window.removeEventListener(AUTH_SHEET_EVENT, handleGlobalOpen)
  }, [])

  async function switchLocale(newLocale: string) {
    const currentPath = window.location.pathname
    const pathWithoutLocale = currentPath.replace(/^\/(sq|en|uk|it)(?=\/|$)/, '') || '/'
    // Task 988: the account language (and the session language) first: the proxy sends every page in another language back to it, so the navigation waits
    try { await setAccountLocale(newLocale) } catch { /* the navigation still runs: the page opens in the language the proxy decides */ }
    router.push(`/${newLocale}${pathWithoutLocale}`)
  }

  function handleLogout() {
    signOut(() => {
      const target = resolvePostSignOutPath(pathname, locale)
      if (target) router.push(target)
      else router.refresh()
    })
  }

  return (
    <HeaderView
      isAuthenticated={!!headerUser}
      user={headerUser}
      locale={locale}
      onOpenAuth={openAuthSheet}
      onSwitchLocale={switchLocale}
      onNavigate={(path) => router.push(path)}
      // Task 988: the admin lives under the language slug
      onOpenAdmin={() => window.open(adminHref(locale, '/admin'), '_blank', 'noopener,noreferrer')}
      onLogout={handleLogout}
      isSigningOut={!!isSigningOut}
      mobileOpen={mobileOpen}
      onOpenMobile={() => setMobileOpen(true)}
      onCloseMobile={() => setMobileOpen(false)}
      logoUrl={logoUrl}
      siteName={siteName}
      chatSlot={headerUser ? <ChatHeaderButton userId={user?.id ?? null} /> : undefined}
      notificationSlot={headerUser ? <NotificationBell userId={user?.id ?? null} /> : undefined}
      authSheetSlot={
        <AuthSheet
          open={authOpen}
          onOpenChange={(open) => {
            setAuthOpen(open)
            if (!open) window.dispatchEvent(new CustomEvent(AUTH_SHEET_CLOSED_EVENT))
          }}
          initialView={authView}
          googleAccount={googleAccount}
          onForgetGoogleAccount={() => {
            forgetRememberedGoogleAccount()
            setGoogleAccount(null)
          }}
          onNewGoogleAccount={() => setAccountLocale(locale)}
        />
      }
    />
  )
}
