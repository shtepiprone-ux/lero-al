'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Avatar, Box, Button, Divider, Group, Stack, Text, useMantineTheme } from '@mantine/core'
import { LogOut } from 'lucide-react'
import { LocaleSwitcher } from '@/components/shared/LocaleSwitcher'
import { MantineDrawer } from '@/design-system/mantine/patterns'

type MobileAuthView = 'login' | 'register' | 'register-agent'

export interface MobileNavDrawerProps {
  opened: boolean
  onClose: () => void
  /** Task 854 (R5, revision 1 N1): `role` is optional so a caller that omits it never shows the
   * agent-only Statistics link. The single production caller, `HeaderView.tsx:194-197`, already
   * passes a `role`-carrying object (its own `user` prop requires `role`, `HeaderView.tsx:52`). */
  user: { name: string | null; avatar_url: string | null; role?: string } | null
  locale: string
  onNavigate: (path: string) => void
  onOpenAuth: (view: MobileAuthView) => void
  onLogout: () => void
  /** Task 1235 (O1235-1): below `xs2` (480px) the bar has no language switcher; the drawer holds it. Optional, like `role`: a caller that omits it shows no switcher. The single production caller, `HeaderView.tsx`, passes it. */
  onSwitchLocale?: (newLocale: string) => void
}

export function MobileNavDrawer({ opened, onClose, user, locale, onNavigate, onOpenAuth, onLogout, onSwitchLocale }: MobileNavDrawerProps) {
  const t = useTranslations('nav')
  const theme = useMantineTheme()

  function navigate(path: string) {
    onClose()
    onNavigate(path)
  }

  function openAuth(view: MobileAuthView) {
    onClose()
    onOpenAuth(view)
  }

  function logout() {
    onLogout()
    onClose()
  }

  function switchLocale(newLocale: string) {
    onClose()
    onSwitchLocale?.(newLocale)
  }

  return (
    <MantineDrawer opened={opened} onClose={onClose} side="right" size="xs">
      <Stack gap="xl">
        {user && (
          // Nested Stack (gap="md"=16px, matching pb-4) so the outer Stack's own gap="xl"
          // (24px, matching gap-6) still lands cleanly between this block and <nav> — Divider
          // itself carries no margin, so nesting is required to reproduce the original's
          // non-uniform 16px-then-24px spacing exactly (see Task 755 report).
          <Stack gap="md">
            <Group gap="sm">
              <Avatar src={user.avatar_url ?? undefined} name={user.name ?? undefined} color="brand" size={theme.other.iconSize.banner} />
              {/* Task 878: raw lh={1.625} removed — theme `sm` lineHeight (1.43) now applies
                  (D81-7, authorized visual-scale change closing the last inline-style hardcode). */}
              <Text size="sm" fw={500}>{user.name}</Text>
            </Group>
            <Divider />
          </Stack>
        )}

        <Stack component="nav" gap={0}>
          <Button component={Link} href={`/${locale}`} variant="transparent" fullWidth justify="flex-start" pl={0} onClick={() => navigate(`/${locale}`)}>
            {t('home')}
          </Button>
          <Button component={Link} href={`/${locale}/listings`} variant="transparent" fullWidth justify="flex-start" pl={0} onClick={() => navigate(`/${locale}/listings`)}>
            {t('listings')}
          </Button>
          {user && (
            <>
              <Button component={Link} href={`/${locale}/cabinet`} variant="transparent" fullWidth justify="flex-start" pl={0} onClick={() => navigate(`/${locale}/cabinet`)}>
                {t('profile')}
              </Button>
              {user.role === 'agent' && (
                <Button
                  component={Link}
                  href={`/${locale}/cabinet/statistics`}
                  variant="transparent"
                  fullWidth
                  justify="flex-start"
                  pl={0}
                  onClick={() => navigate(`/${locale}/cabinet/statistics`)}
                >
                  {t('statistics')}
                </Button>
              )}
              <Button
                component={Link}
                href={`/${locale}/cabinet?tab=listings`}
                variant="transparent"
                fullWidth
                justify="flex-start"
                pl={0}
                onClick={() => navigate(`/${locale}/cabinet?tab=listings`)}
              >
                {t('my_listings')}
              </Button>
              <Button component={Link} href={`/${locale}/favorites`} variant="transparent" fullWidth justify="flex-start" pl={0} onClick={() => navigate(`/${locale}/favorites`)}>
                {t('favorites')}
              </Button>
              <Button
                component={Link}
                href={`/${locale}/listings/create`}
                variant="transparent"
                fullWidth
                justify="flex-start"
                pl={0}
                onClick={() => navigate(`/${locale}/listings/create`)}
              >
                {t('add_listing')}
              </Button>
            </>
          )}
        </Stack>

        {/* Task 1235 (O1235-1): the language, only below `xs2` (480px); from there the bar holds it. */}
        {onSwitchLocale && (
          <Box hiddenFrom="xs2">
            <LocaleSwitcher onSwitch={switchLocale} showLabel fullWidth />
          </Box>
        )}

        {!user && (
          // Divider first, then a nested gap="xs"(8px, matching gap-2) group of buttons —
          // same non-uniform-spacing reasoning as the user block above.
          <Stack gap="md">
            <Divider />
            <Stack gap="xs">
              <Button variant="default" fullWidth onClick={() => openAuth('login')}>
                {t('login')}
              </Button>
              <Button variant="filled" fullWidth onClick={() => openAuth('register')}>
                {t('register')}
              </Button>
              {/* §6a-link — STOP-AND-ASK resolved (owner 2026-07-13): left-aligned, no icon today,
                  consistent with the Logout link below; centered/iconed is a flagged follow-up, not this task. */}
              <Button
                variant="transparent"
                fullWidth
                justify="flex-start"
                pl={0}
                onClick={() => openAuth('register-agent')}
              >
                {t('register_agent')}
              </Button>
            </Stack>
          </Stack>
        )}

        {user && (
          <Stack gap="md">
            <Divider />
            <Button
              variant="transparent"
              color="red"
              fullWidth
              justify="flex-start"
              leftSection={<LogOut size={theme.other.iconSize.standard} />}
              pl={0}
              onClick={logout}
            >
              {t('logout')}
            </Button>
          </Stack>
        )}
      </Stack>
    </MantineDrawer>
  )
}
