'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import {
  LayoutDashboard, ListChecks, Users, MessageSquare,
  MapPin, FileText, Settings, LogOut, ExternalLink, Building2, CircleDollarSign, Briefcase, Flag, Mail, Star, ShieldCheck, LifeBuoy, TrendingUp, PanelBottom, Scale,
} from 'lucide-react'
import { Box, Stack, Text, NavLink, Group, Anchor, ScrollArea, useMantineTheme } from '@mantine/core'
import { AppImage } from '@/design-system/media/AppImage'
import { signOut } from '@/lib/auth/browser'
import { AdminLocaleSwitcher } from '@/components/admin/AdminLocaleSwitcher'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { adminHref, adminRouteOf, type AdminRoute } from '@/lib/auth/adminPages'

interface AdminSidebarProps {
  /** Called after a nav item is activated (Task 852 — closes the AppShell drawer below `lg`). */
  onNavigate?: () => void
  siteName?: string
  /** the saved logo of the settings, already accepted by `isBrandImageUrl` in the admin layout; without it the site name (owner, 2026-12-23) */
  logoUrl?: string | null
  /**
   * Task 1007: the addresses of the items to show (a moderator: the pages the administrator switched on; an administrator: every item). Absent means every item, as the
   * Stories render it; the admin layout always passes the list, `[]` after a failed key read. Display only: every page and loader checks its own key.
   */
  allowedPaths?: readonly string[]
}

export function AdminSidebar({ onNavigate, siteName = 'Lero.al', logoUrl, allowedPaths }: AdminSidebarProps) {
  const t = useTranslations('admin.sidebar')
  const locale = useLocale()
  const pathname = usePathname()
  // Task 988: the items are admin routes (the access table's), matched after the language slug of the address and linked under it
  const route = adminRouteOf(pathname) ?? ''
  const router = useRouter()
  const theme = useMantineTheme()

  const GROUPS: { label: string; items: { href: AdminRoute; label: string; icon: typeof LayoutDashboard }[] }[] = [
    {
      label: t('group_overview'),
      items: [
        { href: '/admin',           label: t('item_dashboard'), icon: LayoutDashboard },
      ],
    },
    {
      label: t('group_management'),
      items: [
        { href: '/admin/listings',  label: t('item_listings'),  icon: ListChecks },
        { href: '/admin/users',     label: t('item_users'),     icon: Users },
        { href: '/admin/support',            label: t('item_support'),            icon: MessageSquare },
        { href: '/admin/inquiries/support', label: t('item_inquiries_support'), icon: LifeBuoy },
        { href: '/admin/inquiries/sales',   label: t('item_inquiries_sales'),   icon: TrendingUp },
        { href: '/admin/reports',           label: t('item_reports'),           icon: Flag },
        { href: '/admin/arbitration',       label: t('item_arbitration'),       icon: Scale },
      ],
    },
    {
      label: t('group_content'),
      items: [
        { href: '/admin/locations',           label: t('item_locations'),           icon: MapPin },
        { href: '/admin/popular-locations',  label: t('item_popular_locations'),  icon: Star },
        { href: '/admin/companies',         label: t('item_companies'),         icon: Briefcase },
        { href: '/admin/pages',             label: t('item_pages'),             icon: FileText },
        { href: '/admin/property-types',    label: t('item_property_types'),    icon: Building2 },
        { href: '/admin/currency',          label: t('item_currency'),          icon: CircleDollarSign },
        { href: '/admin/email-templates',   label: t('item_email_templates'),   icon: Mail },
        { href: '/admin/footer',            label: t('item_footer'),            icon: PanelBottom },
      ],
    },
    {
      label: t('group_system'),
      items: [
        { href: '/admin/settings',     label: t('item_settings'),     icon: Settings },
        { href: '/admin/permissions',  label: t('item_permissions'),  icon: ShieldCheck },
      ],
    },
  ]

  // an item the page keys do not allow is not shown, and a group left with no item is hidden with its heading (owner decision O1007-3); the order and every other item stay as they are
  const visibleGroups = GROUPS.map(group => ({
    ...group,
    items: group.items.filter(item => !allowedPaths || allowedPaths.includes(item.href)),
  })).filter(group => group.items.length > 0)

  function isActive(href: string) {
    return href === '/admin' ? route === '/admin' : route.startsWith(href)
  }

  async function handleLogout() {
    try {
      await signOut()
    } catch {
      // Local session is cleared by the Supabase client even on API failure.
    }
    onNavigate?.()
    router.push('/')
  }

  const [brand, tld] = siteName.split('.').length > 1
    ? [siteName.split('.')[0], '.' + siteName.split('.').slice(1).join('.')]
    : [siteName, '']

  return (
    <Stack data-testid="admin-sidebar" h="100%" gap={0}>
      <ScrollArea flex={1} mih={0} type="auto">
        <Stack gap="lg">
          <Group gap="xs" px="xs" wrap="nowrap">
            <Anchor
              component={Link}
              href={adminHref(locale, '/admin')}
              underline="never"
              fw={700}
              size="md"
              c="brand"
              onClick={onNavigate}
              styles={{ root: { display: 'inline-flex', alignItems: 'center', minHeight: theme.other.touchTarget, minWidth: theme.other.touchTarget } }}
            >
              {logoUrl ? (
                <Box component="span" display="block" h={theme.other.boxSize.siteLogo}>
                  <AppImage src={logoUrl} alt={siteName} variant="brand-logo" priority />
                </Box>
              ) : brand}
            </Anchor>
            {!logoUrl && <Text fw={700} size="md">{tld}</Text>}
            <MantineBadge variant="tone" tone="brand" size="xs">{t('admin_badge')}</MantineBadge>
          </Group>

          <Stack gap="md">
            {visibleGroups.map(group => (
              <Stack key={group.label} gap="tight">
                <Text size="xs" fw={600} c="gray.5" tt="uppercase" px="xs">
                  {group.label}
                </Text>
                {group.items.map(item => (
                  <NavLink
                    key={item.href}
                    component={Link}
                    href={adminHref(locale, item.href)}
                    active={isActive(item.href)}
                    color="brand"
                    label={<Text size="sm" fw={500}>{item.label}</Text>}
                    leftSection={<item.icon size={theme.other.iconSize.standard} />}
                    onClick={onNavigate}
                    styles={{ root: { minHeight: theme.other.touchTarget } }}
                  />
                ))}
              </Stack>
            ))}
          </Stack>
        </Stack>
      </ScrollArea>

      <Stack gap="sm" py="sm">
        <AdminLocaleSwitcher />
        <NavLink
          component="a"
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          label={t('open_site')}
          leftSection={<ExternalLink size={theme.other.iconSize.standard} />}
          styles={{ root: { minHeight: theme.other.touchTarget } }}
        />
        <NavLink
          component="button"
          type="button"
          onClick={handleLogout}
          label={t('logout')}
          leftSection={<LogOut size={theme.other.iconSize.standard} />}
          color="red"
          styles={{ root: { minHeight: theme.other.touchTarget } }}
        />
      </Stack>
    </Stack>
  )
}
