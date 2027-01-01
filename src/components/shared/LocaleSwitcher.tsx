'use client'

import { ChevronDown } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Button, Loader, Text, useMantineTheme } from '@mantine/core'
import { MantineDropdownMenu, type DropdownMenuItemDef } from '@/design-system/mantine/patterns'

export const LOCALES = [
  { code: 'sq', abbr: 'SQ' },
  { code: 'en', abbr: 'EN' },
  { code: 'uk', abbr: 'UA' },
  { code: 'it', abbr: 'IT' },
] as const

export type LocaleCode = typeof LOCALES[number]['code']

interface LocaleSwitcherProps {
  onSwitch: (locale: string) => void
  isPending?: boolean
  showLabel?: boolean
  className?: string
  /** Forwarded to the trigger `Button` (Task 852 — admin sidebar footer). */
  fullWidth?: boolean
}

export function LocaleSwitcher({
  onSwitch,
  isPending = false,
  showLabel = false,
  className,
  fullWidth,
}: LocaleSwitcherProps) {
  const currentLocale = useLocale()
  const t = useTranslations('nav')
  const theme = useMantineTheme()
  const current = LOCALES.find(l => l.code === currentLocale)

  const langLabels: Record<LocaleCode, string> = {
    sq: t('lang_sq'),
    en: t('lang_en'),
    uk: t('lang_uk'),
    it: t('lang_it'),
  }

  const items: DropdownMenuItemDef[] = LOCALES.map(loc => ({
    label: currentLocale === loc.code
      ? <Text span inherit fw={600}>{loc.abbr} {langLabels[loc.code]}</Text>
      : <>{loc.abbr} {langLabels[loc.code]}</>,
    onClick: () => onSwitch(loc.code),
  }))

  return (
    <MantineDropdownMenu
      name={t('language')}
      trigger={
        <Button
          variant="default"
          className={className}
          fullWidth={fullWidth}
          disabled={isPending}
          rightSection={isPending ? <Loader size={theme.other.iconSize.badge} color="currentColor" /> : <ChevronDown size={theme.other.iconSize.badge} />}
        >
          {current?.abbr}
          {showLabel && ` ${langLabels[currentLocale as LocaleCode]}`}
        </Button>
      }
      items={items}
      fullWidthTrigger={fullWidth}
    />
  )
}
