'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Menu } from 'lucide-react'
import { ActionIcon, Anchor, Box, Button, Divider, Flex, Group, Text, useMantineTheme } from '@mantine/core'
import { LocaleSwitcher } from '@/components/shared/LocaleSwitcher'
import { HeaderActions } from '@/components/layout/HeaderActions'
import { UserMenu } from '@/components/layout/UserMenu'
import { MobileNavDrawer } from '@/components/layout/MobileNavDrawer'
import { AppImage } from '@/design-system/media/AppImage'
import type { AuthView } from '@/modules/auth/components/AuthSheet'

// ── NavLinks ──────────────────────────────────────────────────────────────────
//
// Defined at module level (NOT inside HeaderView's render body) so that React sees
// a stable component type across renders. Defining it inside the render body
// creates a new function reference on every render, causing React to see a
// different component type during hydration vs SSR — this shifts the fiber ID
// counter and breaks Base UI's useId()-generated IDs (hydration mismatch).
//
// onNavigate is provided for the mobile sheet usage (closes the drawer).
// Desktop nav omits it — setMobileOpen(false) is a no-op when sheet is closed.

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('nav')
  const locale = useLocale()
  return (
    <>
      <Button
        component={Link}
        href={`/${locale}`}
        variant="transparent"
        onClick={onNavigate}
      >
        {t('home')}
      </Button>
      <Button
        component={Link}
        href={`/${locale}/listings`}
        variant="transparent"
        onClick={onNavigate}
      >
        {t('listings')}
      </Button>
    </>
  )
}

export interface HeaderViewProps {
  isAuthenticated: boolean
  /** Superset of MobileNavDrawer's `user` shape (adds `role`, required by UserMenu — both sub-primitives are unchanged, this just satisfies both contracts with the one object the container already holds). */
  user: { name: string | null; avatar_url: string | null; role: string } | null
  locale: string
  onOpenAuth: (view: AuthView) => void
  onSwitchLocale: (newLocale: string) => void
  onNavigate: (path: string) => void
  onOpenAdmin: () => void
  onLogout: () => void
  /** True while the sign-out transition is pending (Task 876): shows a Mantine `loading` state on
   *  the UserMenu trigger and the mobile hamburger, while the header itself keeps its signed-in layout. */
  isSigningOut?: boolean
  mobileOpen: boolean
  onOpenMobile: () => void
  onCloseMobile: () => void
  /** ChatHeaderButton (Task 1235) — container-owned (own hook), signed-in only; forwarded as-is to HeaderActions, where it stands before the bell. */
  chatSlot?: ReactNode
  /** NotificationBell — container-owned (own hooks + dynamic ssr:false); forwarded as-is to HeaderActions. */
  notificationSlot?: ReactNode
  /** AuthSheet — container-owned (owns authOpen/authView state + the AUTH_SHEET_EVENT listener). */
  authSheetSlot?: ReactNode
  /** Task 989: the saved logo, already accepted by `isBrandImageUrl` in the site layout; without it the wordmark. */
  logoUrl?: string | null
  /** Task 989: the site name, the text alternative of the logo. */
  siteName?: string
}

export function HeaderView({
  isAuthenticated,
  user,
  locale,
  onOpenAuth,
  onSwitchLocale,
  onNavigate,
  onOpenAdmin,
  onLogout,
  isSigningOut,
  mobileOpen,
  onOpenMobile,
  onCloseMobile,
  chatSlot,
  notificationSlot,
  authSheetSlot,
  logoUrl,
  siteName,
}: HeaderViewProps) {
  const tc = useTranslations('common')
  const theme = useMantineTheme()

  return (
    <Box component="header" className="site-header" pos="sticky" top={0} w="100%" bg="white" style={{ zIndex: theme.other.zIndex.siteHeader }}>
      {/* Task 1235 (owner O1235-1): the bar is ONE row at every width, 320px included. The wrap below 390px (Task 590 / D30, Task 879) is removed: the chat icon joins the bell,
          Favorites and the burger, and the language switcher leaves the bar below `xs2` (480px) for the drawer, so the logo and the icon cluster fit one row at 320px. */}
      <Flex
        className="container-wide"
        wrap="nowrap"
        align="center"
        justify="space-between"
        gap="xs"
        h={theme.other.boxSize.siteHeaderBar}
      >
        {/* Logo — Task 989: the saved logo at the wordmark's height, else the wordmark */}
        <Anchor component={Link} href={`/${locale}`} underline="never" fz="xl" fw={700} lh={theme.other.lineHeight.siteWordmark}>
          {logoUrl ? (
            <Box component="span" display="block" h={theme.other.boxSize.siteLogo}>
              <AppImage src={logoUrl} alt={siteName ?? 'Lero.al'} variant="brand-logo" priority />
            </Box>
          ) : (
            <Group component="span" gap="tight" wrap="nowrap">
              <Text span inherit c="brand">Lero</Text>
              <Text span inherit c="gray.8">.al</Text>
            </Group>
          )}
        </Anchor>

        {/* Desktop nav — `visibleFrom="md"` replaces `hidden md:flex`. */}
        <Group gap={0} wrap="nowrap" visibleFrom="md">
          <NavLinks />
        </Group>

        {/* Right side — one compact row sharing the line with the logo at every width (Task 1235; the full-width edge-to-edge row of Task 590 went with the wrap). */}
        <Flex align="center" gap="xs">
          {/* Language switcher — the ONE canonical adaptive LocaleSwitcher (Task 577): its MantineDropdownMenu is already adaptive (anchored menu ≥640, full-width bottom sheet <640).
              Task 1235: from `xs2` (480px) it stays in the bar; below it the same switcher is in the mobile drawer (`MobileNavDrawer`), so the chat icon fits the one-row bar at 320px. */}
          <Box visibleFrom="xs2">
            <LocaleSwitcher onSwitch={onSwitchLocale} />
          </Box>

          {/* Trailing cluster — Task 787 (owner mobile top-bar contract, 2026-09-04): notifications, Favorites and the burger sit GROUPED beside each other, Favorites nearest the
              burger, below `md`. Task 1235: the chat icon is the first of them, before the bell. */}
          <Group gap="xs" wrap="nowrap">
            {/* Chat icon + notification-bell slot + Favorites + guest login/register — HeaderActions primitive (Task 575). The chat icon and the bell stay container-owned
                (own hooks) and are passed as slots — never hook-called inside the primitive. */}
            <HeaderActions
              isAuthenticated={isAuthenticated}
              favoritesHref={`/${locale}/favorites`}
              onOpenAuth={onOpenAuth}
              chatSlot={chatSlot}
              notificationSlot={notificationSlot}
            />

            {/* User menu — desktop, authenticated only (guest login/register live in HeaderActions).
                `visibleFrom="md"` replaces `hidden md:flex`. */}
            {user && (
              <Group gap="xs" wrap="nowrap" visibleFrom="md">
                <UserMenu
                  user={user}
                  locale={locale}
                  onNavigate={onNavigate}
                  onOpenAdmin={onOpenAdmin}
                  onLogout={onLogout}
                  isSigningOut={isSigningOut}
                />
              </Group>
            )}

            {/* Mobile hamburger — icon-only trigger (clause-11 documented exemption), mirrors the
                canonical icon-only ActionIcon reference in DropdownMenu.stories.tsx block 3
                (variant="default", 2.75rem/44px min touch target). */}
            <ActionIcon
              variant="default"
              aria-label={tc('aria_open_menu')}
              hiddenFrom="md"
              mih={theme.other.touchTarget}
              miw={theme.other.touchTarget}
              onClick={onOpenMobile}
              loading={isSigningOut}
            >
              <Menu size={theme.other.iconSize.roomy} />
            </ActionIcon>
            <MobileNavDrawer
              opened={mobileOpen}
              onClose={onCloseMobile}
              user={user}
              locale={locale}
              onNavigate={onNavigate}
              onOpenAuth={onOpenAuth}
              onLogout={onLogout}
              onSwitchLocale={onSwitchLocale}
            />
          </Group>
        </Flex>
      </Flex>

      <Divider />

      {authSheetSlot}
    </Box>
  )
}
