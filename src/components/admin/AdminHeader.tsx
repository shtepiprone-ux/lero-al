'use client'

import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Box, Burger, Group, Text, useMantineTheme } from '@mantine/core'
import { AppImage } from '@/design-system/media/AppImage'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { adminRouteOf } from '@/lib/auth/adminPages'

interface Props {
  opened: boolean
  onOpen: () => void
  siteName?: string
  /** the saved logo of the settings, already accepted by `isBrandImageUrl` in the admin layout; without it the site name (owner, 2026-12-23) */
  logoUrl?: string | null
}

export function AdminHeader({ opened, onOpen, siteName = 'Lero.al', logoUrl }: Props) {
  const theme = useMantineTheme()
  const t = useTranslations('admin.sidebar')
  const tm = useTranslations('admin.mobile_header')
  const pathname = usePathname()

  const PAGE_TITLES: Record<string, string> = {
    '/admin':             t('item_dashboard'),
    '/admin/listings':    t('item_listings'),
    '/admin/users':       t('item_users'),
    '/admin/support':     t('item_support'),
    '/admin/locations':   t('item_locations'),
    '/admin/companies':   t('item_companies'),
    '/admin/reports':     t('item_reports'),
    '/admin/arbitration': t('item_arbitration'),
    '/admin/legal':       t('item_legal'),
    '/admin/settings':    t('item_settings'),
    '/admin/pages-admin':       t('item_pages'),
    '/admin/property-types':    t('item_property_types'),
    '/admin/currency':          t('item_currency'),
    '/admin/email-templates':    t('item_email_templates'),
    '/admin/popular-locations':  t('item_popular_locations'),
  }

  // Task 988: the titles are keyed by the admin route, the address after its language slug
  const title = PAGE_TITLES[adminRouteOf(pathname) ?? ''] ?? 'Admin'
  const [brand, tld] = siteName.includes('.')
    ? [siteName.split('.')[0], '.' + siteName.split('.').slice(1).join('.')]
    : [siteName, '']

  return (
    <Group data-testid="admin-header" h="100%" px="md" justify="space-between" wrap="nowrap">
      <Group gap="sm" wrap="nowrap">
        <Burger
          opened={opened}
          onClick={onOpen}
          hiddenFrom="lg"
          size="sm"
          aria-label={tm('aria_open')}
        />
        <Group gap="tight" hiddenFrom="lg" wrap="nowrap">
          {logoUrl ? (
            <Box component="span" display="block" h={theme.other.boxSize.siteLogo}>
              <AppImage src={logoUrl} alt={siteName} variant="brand-logo" priority />
            </Box>
          ) : (
            <>
              <Text fw={700} size="sm" c="brand">{brand}</Text>
              <Text fw={700} size="sm">{tld}</Text>
            </>
          )}
          <MantineBadge variant="tone" tone="brand" size="xs">{t('admin_badge')}</MantineBadge>
        </Group>
      </Group>
      <Text size="sm" fw={500} c="gray.5" ta="right" miw={0}>
        {title}
      </Text>
    </Group>
  )
}
