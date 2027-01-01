'use client'

import { useTranslations } from 'next-intl'
import { Button, Avatar, Text, useMantineTheme } from '@mantine/core'
import { ChevronDown, User, ListPlus, LogOut, LayoutList, LayoutDashboard, ChartColumn } from 'lucide-react'
import { MantineDropdownMenu, type DropdownMenuItemDef } from '@/design-system/mantine/patterns'

export interface UserMenuProps {
  user: { name: string | null; avatar_url: string | null; role: string }
  locale: string
  onNavigate: (path: string) => void
  onOpenAdmin: () => void
  onLogout: () => void
  /** True while the sign-out transition is pending (Task 876): shows a Mantine `loading` state on the trigger. */
  isSigningOut?: boolean
}

export function UserMenu({ user, locale, onNavigate, onOpenAdmin, onLogout, isSigningOut }: UserMenuProps) {
  const t = useTranslations('nav')
  const theme = useMantineTheme()

  const items: DropdownMenuItemDef[] = [
    { label: t('profile'), icon: <User size={theme.other.iconSize.standard} />, onClick: () => onNavigate(`/${locale}/cabinet`) },
    ...(user.role === 'agent'
      ? [{
          label: t('statistics'),
          icon: <ChartColumn size={theme.other.iconSize.standard} />,
          onClick: () => onNavigate(`/${locale}/cabinet/statistics`),
        }]
      : []),
    { label: t('my_listings'), icon: <LayoutList size={theme.other.iconSize.standard} />, onClick: () => onNavigate(`/${locale}/cabinet?tab=listings`) },
    { label: t('add_listing'), icon: <ListPlus size={theme.other.iconSize.standard} />, onClick: () => onNavigate(`/${locale}/listings/create`), separator: true },
    ...(user.role === 'admin' || user.role === 'moderator'
      ? [{
          label: <Text span inherit fw={500}>{t('admin_dashboard')}</Text>,
          icon: <LayoutDashboard size={theme.other.iconSize.standard} />,
          // brand.8, not the lighter brand shades: menu text needs 4.5:1 on white (WCAG 1.4.3)
          color: 'brand.8',
          onClick: onOpenAdmin,
          separator: true,
        }]
      : []),
    // red.7: the default red.6 is under 4.5:1 on the light red hover (WCAG 1.4.3)
    { label: t('logout'), icon: <LogOut size={theme.other.iconSize.standard} />, color: 'red.7', onClick: onLogout, separator: true },
  ]

  return (
    <MantineDropdownMenu
      // the sheet below 640px is named by the words of the trigger; a person with no name gets the word of the first item
      name={user.name || t('profile')}
      trigger={
        <Button
          variant="default"
          leftSection={<Avatar src={user.avatar_url ?? undefined} name={user.name ?? undefined} color="brand" size={theme.other.iconSize.feature} />}
          rightSection={<ChevronDown size={theme.other.iconSize.badge} />}
          loading={isSigningOut}
        >
          <Text component="span" inherit>{user.name}</Text>
        </Button>
      }
      items={items}
    />
  )
}
